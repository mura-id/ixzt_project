const PREVIEW_CHARS = 120;

/** Notification text; never leaks view-once content. */
function preview(message) {
  if (message.viewOnce === true) return "Media sekali lihat";
  const text = String(message.text || "").trim();
  return text ? text.slice(0, PREVIEW_CHARS) : "Pesan baru";
}

/**
 * Sends a data push to every chat member except the author and prunes dead tokens.
 * `messaging` is admin.messaging(); injected so tests can fake it.
 */
async function notifyNewMessage(db, messaging, chatId, message) {
  // The chat document is the authority on membership, not the message
  const chat = await db.collection("chats").doc(chatId).get();
  if (!chat.exists) return 0;
  const recipients = (chat.data().memberUids || []).filter((uid) => uid !== message.authorUid);

  const tokenDocs = [];
  for (let i = 0; i < recipients.length; i += 30) {
    const snap = await db.collection("fcm_tokens").where("uid", "in", recipients.slice(i, i + 30)).get();
    tokenDocs.push(...snap.docs);
  }

  let delivered = 0;
  for (let i = 0; i < tokenDocs.length; i += 500) {
    const batch = tokenDocs.slice(i, i + 500);
    const result = await messaging.sendEachForMulticast({
      tokens: batch.map((doc) => doc.id),
      data: {
        type: "message",
        chatId,
        senderId: String(message.authorUid || ""),
        title: String(message.senderName || "iXZT"),
        body: preview(message),
      },
      android: { priority: "high" },
    });
    delivered += result.successCount;
    await Promise.all(result.responses.map((response, index) => {
      const code = response.error && response.error.code;
      return code === "messaging/registration-token-not-registered" ? batch[index].ref.delete() : null;
    }));
  }
  return delivered;
}

module.exports = { notifyNewMessage };
