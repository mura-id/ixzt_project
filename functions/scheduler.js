const { FieldValue } = require("firebase-admin/firestore");

/**
 * Sends one due scheduled message. The chat message and the SENT status are written in the
 * same transaction, so overlapping runs cannot send it twice and a failure leaves it PENDING
 * for the next run. Problems that a retry cannot fix mark it FAILED.
 */
async function sendOne(db, ref, now) {
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return "skipped";
    const data = snap.data();
    if (data.status !== "PENDING" || data.scheduledForEpochMs > now) return "skipped";

    const uid = ref.parent.parent.id; // owner comes from the path, never from the document
    const fail = (reason) => {
      tx.update(ref, { status: "FAILED", lastError: reason, updatedAt: FieldValue.serverTimestamp() });
      return "failed";
    };
    const text = String(data.text || "").slice(0, 4000);
    if (!text || !/^[a-zA-Z0-9_\-]{1,128}$/.test(String(data.chatId))) return fail("invalid data");

    const chatRef = db.collection("chats").doc(data.chatId);
    const [chat, user] = await tx.getAll(chatRef, db.collection("users").doc(uid));
    const room = chat.exists ? chat.data() : null;
    const profile = user.exists ? user.data() : {};
    if (!room || !(room.memberUids || []).includes(uid)) return fail("not a member");
    if (room.onlyAdminsCanPost === true && !(room.adminUids || []).includes(uid)) return fail("posting not allowed");
    if (profile.banned === true) return fail("account banned");

    const stamp = FieldValue.serverTimestamp();
    const expiresIn = Number(room.disappearTimerSeconds || 0);
    tx.create(chatRef.collection("messages").doc(`sched_${ref.id}`), {
      chatId: data.chatId,
      authorUid: uid,
      senderType: "USER",
      senderName: String(profile.displayName || "Pengguna").slice(0, 60),
      memberUids: room.memberUids.slice(0, 500),
      messageType: "TEXT",
      text,
      mediaDataBase64: "",
      mediaUrl: "",
      viewOnce: false,
      viewOnceOpened: false,
      viewedByUids: [uid],
      edited: false,
      pinned: false,
      deletedForAll: false,
      deliveryStatus: "DELIVERED",
      readByUids: [uid],
      reactionEntries: [],
      pollOptions: [],
      pollVotes: [],
      expiresAtEpochMs: expiresIn > 0 ? now + expiresIn * 1000 : 0,
      createdAt: stamp,
      updatedAt: stamp,
    });
    tx.update(chatRef, {
      lastMessageText: text.slice(0, 500),
      lastMessageSenderId: uid,
      lastMessageAt: stamp,
      updatedAt: stamp,
    });
    tx.update(ref, { status: "SENT", sentAt: stamp, updatedAt: stamp });
    return "sent";
  });
}

async function processDueScheduled(db, now = Date.now()) {
  const due = await db.collectionGroup("scheduled_messages")
    .where("status", "==", "PENDING")
    .where("scheduledForEpochMs", "<=", now)
    .limit(100)
    .get();
  const totals = { sent: 0, failed: 0, skipped: 0, errors: 0 };
  for (const doc of due.docs) {
    try {
      totals[await sendOne(db, doc.ref, now)] += 1;
    } catch (error) {
      totals.errors += 1;
      console.error("Scheduled message left pending:", error.code || error.name);
    }
  }
  return totals;
}

module.exports = { processDueScheduled };
