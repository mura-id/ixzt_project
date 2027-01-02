// Security rules and view-once server logic, run against the Firebase emulators.
const {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
} = require("@firebase/rules-unit-testing");
const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const { createRequire } = require("node:module");
const firebase = require("firebase/compat/app");
require("firebase/compat/firestore");
require("firebase/compat/storage");

const fnRequire = createRequire(`${__dirname}/functions/index.js`);
const admin = fnRequire("firebase-admin");
const { getFirestore } = fnRequire("firebase-admin/firestore");
const { consumeViewOnce } = fnRequire("./viewOnce");
const { notifyNewMessage } = fnRequire("./push");
const { processDueScheduled } = fnRequire("./scheduler");

const PROJECT_ID = process.env.GCLOUD_PROJECT || "demo-no-project";
const ALICE = "alice";
const BOB = "bob";
const EVE = "eve";
const now = () => firebase.firestore.FieldValue.serverTimestamp();
const inc = () => firebase.firestore.FieldValue.increment(1);

let env;
let adminDb;

before(async () => {
  const [fsHost, fsPort] = (process.env.FIRESTORE_EMULATOR_HOST || "127.0.0.1:8085").split(":");
  const [stHost, stPort] = (process.env.FIREBASE_STORAGE_EMULATOR_HOST || "127.0.0.1:9199").split(":");
  env = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: { rules: fs.readFileSync("./firestore.rules", "utf8"), host: fsHost, port: Number(fsPort) },
    storage: { rules: fs.readFileSync("./storage.rules", "utf8"), host: stHost, port: Number(stPort) },
  });
  adminDb = getFirestore(admin.initializeApp({ projectId: PROJECT_ID }, "security-test"));
});

after(async () => {
  await env.cleanup();
});

beforeEach(async () => {
  await env.clearFirestore();
  await adminDb.doc("chats/c1").set({ memberUids: [ALICE, BOB] });
});

const dbOf = (uid) => env.authenticatedContext(uid, { email: `${uid}@example.com`, email_verified: true }).firestore();

const message = (extra = {}) => ({
  chatId: "c1",
  authorUid: ALICE,
  senderType: "USER",
  senderName: "Alice",
  memberUids: [ALICE, BOB],
  messageType: "TEXT",
  text: "hi",
  createdAt: now(),
  updatedAt: now(),
  ...extra,
});

// Same batch shape as IxztChatRepository.commitMessage
function send(db, id, { newWindow, extra, secret, uid = ALICE } = {}) {
  const batch = db.batch();
  const rate = { lastMessageId: id, lastWriteAt: now(), count: newWindow ? 1 : inc() };
  if (newWindow) rate.windowStart = now();
  batch.set(db.doc(`rate_limits/${uid}`), rate, { merge: true });
  batch.set(db.doc(`chats/c1/messages/${id}`), message(extra));
  if (secret) batch.set(db.doc(`chats/c1/messages/${id}/secret/media`), { mediaDataBase64: secret });
  return batch.commit();
}

test("message without a rate counter write is rejected", async () => {
  await assertFails(dbOf(ALICE).doc("chats/c1/messages/m0").set(message()));
});

test("20 messages per minute pass, the 21st and counter resets are rejected", async () => {
  const db = dbOf(ALICE);
  await assertSucceeds(send(db, "m1", { newWindow: true }));
  for (let i = 2; i <= 20; i++) await assertSucceeds(send(db, `m${i}`));
  await assertFails(send(db, "m21"));
  await assertFails(send(db, "m21", { newWindow: true }));
  await assertFails(db.doc(`rate_limits/${ALICE}`).delete());
});

test("an expired window can be restarted", async () => {
  await adminDb.doc(`rate_limits/${ALICE}`).set({
    windowStart: new Date(Date.now() - 120000),
    lastWriteAt: new Date(Date.now() - 120000),
    lastMessageId: "old",
    count: 20,
  });
  const db = dbOf(ALICE);
  await assertFails(send(db, "m1"));
  await assertSucceeds(send(db, "m1", { newWindow: true }));
});

test("one counter write cannot cover two messages", async () => {
  const db = dbOf(ALICE);
  const batch = db.batch();
  batch.set(db.doc(`rate_limits/${ALICE}`), { lastMessageId: "a", lastWriteAt: now(), windowStart: now(), count: 1 });
  batch.set(db.doc("chats/c1/messages/a"), message());
  batch.set(db.doc("chats/c1/messages/b"), message());
  await assertFails(batch.commit());
});

const viewOnce = { viewOnce: true, viewOnceOpened: false, messageType: "IMAGE", mediaDataBase64: "", mediaUrl: "" };

test("view-once payload cannot sit on the readable message document", async () => {
  await assertFails(send(dbOf(ALICE), "v0", { newWindow: true, extra: { ...viewOnce, mediaDataBase64: "AAAA" } }));
});

test("view-once secret is write-once and unreadable by every client", async () => {
  await assertSucceeds(send(dbOf(ALICE), "v1", { newWindow: true, extra: viewOnce, secret: "AAAA" }));
  for (const uid of [ALICE, BOB]) {
    await assertFails(dbOf(uid).doc("chats/c1/messages/v1/secret/media").get());
    await assertFails(dbOf(uid).doc("chats/c1/messages/v1/secret/media").set({ mediaDataBase64: "BBBB" }));
  }
  // the recipient cannot mark it unopened or opened by hand
  await assertFails(dbOf(BOB).doc("chats/c1/messages/v1").update({ viewOnceOpened: true, updatedAt: now() }));
  await assertFails(dbOf(BOB).doc("chats/c1/messages/v1").update({ viewedByUids: [BOB], updatedAt: now() }));
});

test("getViewOnceMedia logic hands the payload out exactly once", async () => {
  await assertSucceeds(send(dbOf(ALICE), "v2", { newWindow: true, extra: viewOnce, secret: "AAAA" }));
  await assert.rejects(consumeViewOnce(adminDb, EVE, "c1", "v2"), { code: "permission-denied" });
  await assert.rejects(consumeViewOnce(adminDb, ALICE, "c1", "v2"), { code: "permission-denied" });
  const [a, b] = await Promise.all([
    consumeViewOnce(adminDb, BOB, "c1", "v2"),
    consumeViewOnce(adminDb, BOB, "c1", "v2"),
  ]);
  assert.deepStrictEqual([a.status, b.status].sort(), ["already_opened", "granted"]);
  assert.strictEqual((a.mediaDataBase64 || b.mediaDataBase64), "AAAA");
  assert.strictEqual((await adminDb.doc("chats/c1/messages/v2/secret/media").get()).exists, false);
  assert.strictEqual((await adminDb.doc("chats/c1/messages/v2").get()).data().viewOnceOpened, true);
});

test("stories are limited to one per 3 seconds", async () => {
  const db = dbOf(ALICE);
  const story = (id) => {
    const batch = db.batch();
    batch.set(db.doc(`story_limits/${ALICE}`), { lastStoryId: id, lastStoryAt: now() });
    batch.set(db.doc(`stories/${id}`), {
      authorUid: ALICE,
      authorName: "Alice",
      backgroundPreset: "BLUE",
      active: true,
      expiresAtEpochMs: Date.now() + 86400000,
      createdAt: now(),
      updatedAt: now(),
    });
    return batch.commit();
  };
  await assertSucceeds(story("s1"));
  await assertFails(story("s2"));
});

test("chat media: only the owner of the folder can upload and read, never overwrite", async () => {
  const bucket = `gs://${PROJECT_ID}.appspot.com`;
  const ref = (uid, path) => env.authenticatedContext(uid).storage(bucket).ref(path);
  const put = (uid, path, type = "image/jpeg") =>
    ref(uid, path).put(new Uint8Array([1, 2, 3]), { contentType: type }).then(() => {});
  const path = `chats/c1/${ALICE}/${Date.now()}/media`;
  await assertSucceeds(put(ALICE, path));
  await assertFails(put(ALICE, path));
  await assertFails(put(EVE, `chats/c1/${ALICE}/x/media`));
  await assertFails(put(ALICE, `chats/c1/${ALICE}/y/media`, "text/html"));
  await assertFails(ref(EVE, path).getDownloadURL());
  await assertSucceeds(ref(ALICE, path).getDownloadURL());
});

test("FCM tokens can only be bound to the caller and are never readable", async () => {
  const ref = dbOf(ALICE).doc("fcm_tokens/token-a");
  await assertFails(ref.set({ uid: BOB, updatedAt: now() }));
  await assertSucceeds(ref.set({ uid: ALICE, updatedAt: now() }));
  await assertFails(ref.get());
  await assertFails(dbOf(EVE).doc("fcm_tokens/token-a").delete());
});

test("push goes to other chat members only, hides view-once text and prunes dead tokens", async () => {
  await adminDb.doc("fcm_tokens/alice-phone").set({ uid: ALICE });
  await adminDb.doc("fcm_tokens/bob-phone").set({ uid: BOB });
  await adminDb.doc("fcm_tokens/bob-old").set({ uid: BOB });
  await adminDb.doc("fcm_tokens/eve-phone").set({ uid: EVE });
  let sent;
  const messaging = {
    async sendEachForMulticast(payload) {
      sent = payload;
      return {
        successCount: 1,
        responses: payload.tokens.map((token) =>
          token === "bob-old" ? { error: { code: "messaging/registration-token-not-registered" } } : {}),
      };
    },
  };
  await notifyNewMessage(adminDb, messaging, "c1", { authorUid: ALICE, senderName: "Alice", viewOnce: true, text: "x" });
  assert.deepStrictEqual([...sent.tokens].sort(), ["bob-old", "bob-phone"]);
  assert.strictEqual(sent.data.body, "Media sekali lihat");
  assert.strictEqual((await adminDb.doc("fcm_tokens/bob-old").get()).exists, false);
});

test("a due scheduled message is sent exactly once; non-members are marked FAILED", async () => {
  const due = { chatId: "c1", text: "later", status: "PENDING", scheduledForEpochMs: Date.now() - 1000 };
  await adminDb.doc(`users/${ALICE}/scheduled_messages/s1`).set({ ...due, userId: ALICE });
  await adminDb.doc(`users/${EVE}/scheduled_messages/s2`).set({ ...due, userId: EVE });
  await adminDb.doc(`users/${ALICE}/scheduled_messages/s3`).set({ ...due, scheduledForEpochMs: Date.now() + 600000 });

  await Promise.all([processDueScheduled(adminDb), processDueScheduled(adminDb)]);
  await processDueScheduled(adminDb);

  const messages = await adminDb.collection("chats/c1/messages").get();
  assert.deepStrictEqual(messages.docs.map((doc) => doc.id), ["sched_s1"]);
  assert.strictEqual((await adminDb.doc(`users/${ALICE}/scheduled_messages/s1`).get()).data().status, "SENT");
  assert.strictEqual((await adminDb.doc(`users/${EVE}/scheduled_messages/s2`).get()).data().status, "FAILED");
  assert.strictEqual((await adminDb.doc(`users/${ALICE}/scheduled_messages/s3`).get()).data().status, "PENDING");
});

test("bug reports are readable only by their author and written only by the server", async () => {
  await adminDb.doc("bug_reports/r1").set({ uid: ALICE, status: "PENDING" });
  await assertSucceeds(dbOf(ALICE).doc("bug_reports/r1").get());
  await assertFails(dbOf(EVE).doc("bug_reports/r1").get());
  await assertFails(dbOf(ALICE).doc("bug_reports/r2").set({ uid: ALICE }));
});

test("bug report screenshots: owner-only JPEG upload", async () => {
  const ref = (uid) => env.authenticatedContext(uid).storage().ref(`users/${ALICE}/bug_reports/shot.jpg`);
  const put = (uid, contentType) => ref(uid).put(new Uint8Array([1, 2, 3]), { contentType }).then(() => {});
  await assertFails(put(EVE, "image/jpeg"));
  await assertFails(put(ALICE, "text/html"));
  await assertSucceeds(put(ALICE, "image/jpeg"));
  await assertFails(ref(EVE).getDownloadURL());
});

test("reportBug accepts a report once, deduplicates per account and rate limits", async () => {
  if (!admin.apps.some((app) => app && app.name === "[DEFAULT]")) admin.initializeApp({ projectId: PROJECT_ID });
  admin.auth().verifyIdToken = async (uid) => ({ uid });
  const { reportBug } = fnRequire("./bugReport");
  const post = (uid, title) => new Promise((resolve) => {
    const res = {
      setHeader() {},
      getHeader() {},
      on() {},
      status(code) { this.code = code; return this; },
      json(body) { resolve({ code: this.code, body }); },
    };
    const req = {
      method: "POST",
      ip: "203.0.113.7",
      headers: {},
      get: () => `Bearer ${uid}`,
      header: () => undefined,
      body: { title, description: "long enough description" },
    };
    reportBug(req, res);
  });
  const first = await post(ALICE, "crash on start");
  assert.strictEqual(first.code, 202);
  const again = await post(ALICE, "Crash on  start");
  assert.strictEqual(again.body.reportId, first.body.reportId);
  assert.strictEqual((await post(BOB, "crash on start")).code, 202);
  for (let i = 2; i <= 5; i++) assert.strictEqual((await post(ALICE, `different bug ${i}`)).code, 202);
  assert.strictEqual((await post(ALICE, "one report too many")).code, 429);
});
