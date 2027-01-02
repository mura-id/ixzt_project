/** Report Bug (beta), taken from PR #27. Loaded by index.js. */
const functions = require("firebase-functions/v1");
const admin = require("firebase-admin");
const { getFirestore } = require("firebase-admin/firestore");
const getNamedDb = () => getFirestore(admin.app(), "ai-studio-android-ixzt-ed82b6d6-d029-425b-a64c-785477b25ada");

// Report Bug (beta): HTTPS submit -> PENDING doc -> scheduled worker -> GitHub
// ---------------------------------------------------------------------------
const { defineSecret, defineString } = require("firebase-functions/params");
const crypto = require("crypto");

const GITHUB_TOKEN = defineSecret("GITHUB_TOKEN"); // secret, issues write scope
const GITHUB_REPO = defineString("GITHUB_REPO"); // required param, "owner/repo"
const BUG_REPORTS = "bug_reports";

const USER_RATE_MAX = 5; // per uid per window
const IP_RATE_MAX = 10; // per hashed ip per window
const RATE_WINDOW_MS = 15 * 60 * 1000;
const DEDUPE_WINDOW_MS = 24 * 60 * 60 * 1000;
const MAX_ATTEMPTS = 5;
const LEASE_MS = 5 * 60 * 1000; // claim lease while calling GitHub
// These labels must already exist in the target repo, or GitHub answers 422.
const GITHUB_LABELS = ["bug", "beta"];

function sha256Hex(value) {
  return crypto.createHash("sha256").update(value, "utf8").digest("hex");
}

function normalizeForHash(text) {
  return String(text || "").toLowerCase().replace(/\s+/g, " ").trim();
}

/**
 * Strict payload validation. Unknown keys are rejected so the schema can never
 * drift silently; over-long values are rejected rather than truncated.
 */
function validatePayload(body) {
  const bad = (field) => ({ error: "INVALID_PAYLOAD", field: field || null });
  // Trust boundary: strip control characters the client should have removed.
  const strip = (s) => s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "");
  if (!body || typeof body !== "object" || Array.isArray(body)) return bad();
  const allowed = [
    "title", "description", "steps", "expected", "actual",
    "screenshotUrl", "appVersion", "deviceModel",
  ];
  if (Object.keys(body).some((k) => !allowed.includes(k))) return bad();

  const out = {};
  if (typeof body.title !== "string" || typeof body.description !== "string") return bad();
  out.title = strip(body.title).trim();
  out.description = strip(body.description).trim();
  if (out.title.length < 5 || out.title.length > 200) return bad("title");
  if (out.description.length < 10 || out.description.length > 5000) return bad("description");

  for (const key of ["steps", "expected", "actual"]) {
    const value = body[key];
    if (value === undefined || value === null) { out[key] = null; continue; }
    if (typeof value !== "string") return bad(key);
    const cleaned = strip(value);
    if (cleaned.length > 4000) return bad(key);
    out[key] = cleaned.trim() || null;
  }
  for (const key of ["appVersion", "deviceModel"]) {
    const value = body[key];
    if (value === undefined || value === null) { out[key] = null; continue; }
    if (typeof value !== "string" || value.length > 64) return bad(key);
    out[key] = value.trim().slice(0, 64) || null;
  }

  out.screenshotUrl = null;
  if (body.screenshotUrl !== undefined && body.screenshotUrl !== null) {
    if (typeof body.screenshotUrl !== "string" || body.screenshotUrl.length > 512) return bad("screenshotUrl");
    let parsed;
    try {
      parsed = new URL(body.screenshotUrl);
    } catch (e) {
      return bad("screenshotUrl");
    }
    // Only Firebase download URLs are accepted — no arbitrary URLs in issues.
    if (parsed.protocol !== "https:" || parsed.hostname !== "firebasestorage.googleapis.com") {
      return bad("screenshotUrl");
    }
    out.screenshotUrl = parsed.toString();
  }
  return { ok: out };
}

// Filtering by time in the query keeps old reports from pushing recent ones out of the limit.
const recent = (db, field, value, sinceMs) => db.collection(BUG_REPORTS)
  .where(field, "==", value)
  .where("createdAt", ">", admin.firestore.Timestamp.fromMillis(sinceMs));

async function recentCount(db, field, value, windowMs, now) {
  return (await recent(db, field, value, now - windowMs).limit(30).get()).size;
}

exports.reportBug = functions.https.onRequest(async (req, res) => {
  if (req.method !== "POST") {
    res.status(405).json({ error: "METHOD_NOT_ALLOWED" });
    return;
  }
  const authHeader = req.get("authorization") || "";
  const idToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
  if (!idToken) {
    res.status(401).json({ error: "UNAUTHENTICATED" });
    return;
  }
  let uid;
  try {
    uid = (await admin.auth().verifyIdToken(idToken)).uid;
  } catch (err) {
    // Never log the token or the underlying verification error.
    res.status(401).json({ error: "UNAUTHENTICATED" });
    return;
  }

  const checked = validatePayload(req.body);
  if (!checked.ok) {
    res.status(400).json(checked);
    return;
  }
  const payload = checked.ok;

  const db = getNamedDb();
  const now = Date.now();
  // Raw IP is never stored — only a salted hash for abuse rate limiting.
  const ipRaw = String(req.ip || "");
  const ipHash = ipRaw ? sha256Hex("ixzt-report-ip:" + ipRaw) : null;
  // Per account: another user's identical report must not be handed back
  const dedupeHash = sha256Hex(
    uid + "\n" + normalizeForHash(payload.title) + "\n" + normalizeForHash(payload.steps || "")
  );

  try {
    const [userRecent, ipRecent, dupSnap] = await Promise.all([
      recentCount(db, "uid", uid, RATE_WINDOW_MS, now),
      ipHash ? recentCount(db, "ipHash", ipHash, RATE_WINDOW_MS, now) : Promise.resolve(0),
      recent(db, "dedupeHash", dedupeHash, now - DEDUPE_WINDOW_MS).limit(1).get(),
    ]);
    if (userRecent >= USER_RATE_MAX || ipRecent >= IP_RATE_MAX) {
      res.status(429).json({ error: "RATE_LIMITED" });
      return;
    }

    // Same normalized title+steps within 24h: return the existing report
    // instead of creating a second one (idempotent for double-taps too).
    const duplicate = dupSnap.docs[0];
    if (duplicate) {
      const data = duplicate.data();
      res.status(200).json({
        reportId: duplicate.id,
        status: data.status,
        issueNumber: data.issueNumber || null,
        htmlUrl: data.htmlUrl || null,
        duplicate: true,
      });
      return;
    }

    const ref = db.collection(BUG_REPORTS).doc();
    await ref.set({
      uid,
      title: payload.title,
      description: payload.description,
      steps: payload.steps,
      expected: payload.expected,
      actual: payload.actual,
      screenshotUrl: payload.screenshotUrl,
      appVersion: payload.appVersion,
      deviceModel: payload.deviceModel,
      dedupeHash,
      ipHash,
      status: "PENDING",
      attempts: 0,
      nextAttemptAt: admin.firestore.Timestamp.fromMillis(now),
      issueNumber: null,
      htmlUrl: null,
      errorCode: null,
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    });
    res.status(202).json({ reportId: ref.id, status: "PENDING", duplicate: false });
  } catch (err) {
    console.error("reportBug failed:", err && err.code ? err.code : "unknown");
    res.status(500).json({ error: "INTERNAL" });
  }
});

function githubBackoffMs(attempt, githubResponse) {
  const base = Math.min(30000 * Math.pow(2, attempt), 15 * 60 * 1000);
  const reset = githubResponse.headers.get("x-ratelimit-reset"); // epoch seconds
  if (reset) {
    const untilReset = Number(reset) * 1000 - Date.now();
    if (untilReset > 0) return Math.min(Math.max(base, untilReset), 60 * 60 * 1000);
  }
  return base;
}

/**
 * Keeps arbitrary @handles in user text from notifying real GitHub users
 * through the bot's issue (zero-width space after @, renders identically).
 */
function escapeMentions(text) {
  return String(text || "").replace(/@/g, "@\u200B");
}

function buildIssueBody(data, reportId) {
  const section = (heading, text) => (text ? `### ${heading}\n\n${escapeMentions(text)}\n\n` : "");
  const meta = [
    `Metadata: iXZT ${data.appVersion || "?"}`,
    data.deviceModel || "?",
    `reportId: ${reportId}`,
  ].join(" • ");
  return [
    section("Deskripsi", data.description),
    section("Langkah Reproduksi", data.steps),
    section("Expected Result", data.expected),
    section("Actual Result", data.actual),
    data.screenshotUrl ? `Screenshot: ${data.screenshotUrl}\n\n` : "",
    `---\n\n${meta}\n`,
  ].join("");
}

async function callGitHub(token, repo, title, body) {
  return fetch(`https://api.github.com/repos/${repo}/issues`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      accept: "application/vnd.github+json",
      "content-type": "application/json",
      "x-github-api-version": "2022-11-28",
      "user-agent": "ixzt-bug-reporter",
    },
    body: JSON.stringify({ title: escapeMentions(title), body, labels: GITHUB_LABELS }),
  });
}

/**
 * Scheduled worker: claims due PENDING reports transactionally (lease via
 * nextAttemptAt) and creates the GitHub issue. A crashed worker simply lets
 * the lease expire and the next run retries — safe to run every minute.
 *
 * shortcut: if the process dies between GitHub's 201 and the CREATED write,
 * the retry can create a duplicate issue (GitHub's issues API has no
 * idempotency key). Upgrade path: search for the `reportId:` marker with
 * GET /search/issues before creating when attempts > 0.
 */
exports.processBugReports = functions
  .runWith({ secrets: [GITHUB_TOKEN], timeoutSeconds: 120 })
  .pubsub.schedule("every 1 minutes")
  .onRun(async () => {
    const repo = GITHUB_REPO.value();
    if (!repo || !repo.includes("/")) {
      console.error("processBugReports: GITHUB_REPO param is not configured");
      return null;
    }
    const token = GITHUB_TOKEN.value();
    const db = getNamedDb();
    const now = Date.now();

    const snap = await db.collection(BUG_REPORTS).where("status", "==", "PENDING").limit(20).get();
    const due = snap.docs.filter((doc) => {
      const next = doc.data().nextAttemptAt;
      return !next || next.toMillis() <= now;
    });

    for (const doc of due.slice(0, 5)) {
      const data = doc.data();
      const attempt = data.attempts || 0;
      if (attempt >= MAX_ATTEMPTS) {
        await doc.ref.update({
          status: "FAILED",
          errorCode: "MAX_ATTEMPTS",
          updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        });
        continue;
      }

      const claimed = await db.runTransaction(async (tx) => {
        const fresh = await tx.get(doc.ref);
        const current = fresh.data();
        if (current.status !== "PENDING") return false;
        const next = current.nextAttemptAt ? current.nextAttemptAt.toMillis() : 0;
        if (next > now) return false;
        tx.update(doc.ref, {
          attempts: (current.attempts || 0) + 1,
          nextAttemptAt: admin.firestore.Timestamp.fromMillis(now + LEASE_MS),
          updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        });
        return true;
      });
      if (!claimed) continue;

      // No payload content and no token in these logs.
      let outcome;
      try {
        const github = await callGitHub(token, repo, data.title, buildIssueBody(data, doc.id));
        if (github.ok) {
          const json = await github.json();
          outcome = { code: "CREATED", issueNumber: json.number, htmlUrl: json.html_url };
        } else if (github.status === 401 || github.status === 404 || github.status === 422) {
          // Permanent: bad token, bad repo, or invalid payload/labels.
          outcome = {
            code: github.status === 401 ? "GITHUB_AUTH"
              : github.status === 404 ? "GITHUB_REPO" : "GITHUB_VALIDATION",
            retryable: false,
          };
        } else if (github.status === 403 || github.status === 429) {
          outcome = { code: "GITHUB_RATE_LIMIT", retryable: true, backoffMs: githubBackoffMs(attempt + 1, github) };
        } else {
          outcome = { code: "GITHUB_SERVER", retryable: true };
        }
      } catch (err) {
        outcome = { code: "NETWORK", retryable: true };
      }

      const attemptsUsed = attempt + 1;
      const stamped = { updatedAt: admin.firestore.FieldValue.serverTimestamp() };
      if (outcome.code === "CREATED") {
        await doc.ref.update({
          ...stamped,
          status: "CREATED",
          issueNumber: outcome.issueNumber,
          htmlUrl: outcome.htmlUrl,
          errorCode: null,
          nextAttemptAt: null,
        });
      } else if (outcome.retryable && attemptsUsed < MAX_ATTEMPTS) {
        const backoff = outcome.backoffMs || Math.min(30000 * Math.pow(2, attemptsUsed), 15 * 60 * 1000);
        await doc.ref.update({
          ...stamped,
          errorCode: outcome.code,
          nextAttemptAt: admin.firestore.Timestamp.fromMillis(now + backoff),
        });
      } else {
        await doc.ref.update({ ...stamped, status: "FAILED", errorCode: outcome.code });
      }
      console.log("processBugReports", doc.id, "attempt", attemptsUsed, "->", outcome.code);
    }
    return null;
  });
