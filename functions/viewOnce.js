const { HttpsError } = require("firebase-functions/v2/https");
const { FieldValue } = require("firebase-admin/firestore");

/**
 * Hands a view-once payload to one chat member, exactly once, and removes it.
 * Kept separate from index.js so it can be tested against the Firestore emulator.
 */
async function consumeViewOnce(db, uid, chatId, messageId) {
  const chatRef = db.collection("chats").doc(chatId);
  const msgRef = chatRef.collection("messages").doc(messageId);
  const secretRef = msgRef.collection("secret").doc("media");

  return db.runTransaction(async (tx) => {
    const [chat, msg, secret] = await tx.getAll(chatRef, msgRef, secretRef);
    if (!chat.exists || !msg.exists) {
      throw new HttpsError("not-found", "Pesan tidak ditemukan.");
    }
    if (!(chat.data().memberUids || []).includes(uid)) {
      throw new HttpsError("permission-denied", "Anda bukan anggota obrolan ini.");
    }
    const data = msg.data();
    if (data.viewOnce !== true) {
      throw new HttpsError("failed-precondition", "Bukan pesan sekali lihat.");
    }
    if (data.authorUid === uid) {
      throw new HttpsError("permission-denied", "Pengirim tidak bisa membuka medianya sendiri.");
    }
    const expired = data.expiresAtEpochMs > 0 && data.expiresAtEpochMs < Date.now();
    // Older messages kept the payload on the message document itself
    const media = (secret.exists && secret.data().mediaDataBase64) || data.mediaDataBase64 || data.mediaUrl || "";
    if (data.viewOnceOpened === true || data.deletedForAll === true || expired || !media) {
      return { status: "already_opened", mediaDataBase64: "" };
    }
    tx.update(msgRef, {
      viewOnceOpened: true,
      viewedByUids: FieldValue.arrayUnion(uid),
      mediaDataBase64: "",
      mediaUrl: "",
      updatedAt: FieldValue.serverTimestamp(),
    });
    tx.delete(secretRef);
    return { status: "granted", mediaDataBase64: media };
  });
}

module.exports = { consumeViewOnce };
