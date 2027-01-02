process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:8085';
process.env.FIREBASE_AUTH_EMULATOR_HOST = '127.0.0.1:9099';
const { initializeApp } = require('firebase-admin/app');
const { getAuth } = require('firebase-admin/auth');
const { getFirestore, Timestamp } = require('firebase-admin/firestore');
const app = initializeApp({ projectId: 'gen-lang-client-0067155331' });
const db = getFirestore(app, 'ai-studio-android-ixzt-ed82b6d6-d029-425b-a64c-785477b25ada');
const ago = (min) => Timestamp.fromMillis(Date.now() - min * 60000);
const people = [
  ['demoMura', 'Mura', 'mura_id', 'Lagi ngoding FISCHORIA', '\u{1F3A3}'],
  ['uDimas', 'Dimas Pratama', 'dimasp', 'Available on iXZT', '\u{1F680}'],
  ['uSari', 'Sari Wulandari', 'sariw', 'Desain dulu, tidur belakangan', '\u{1F3A8}'],
  ['uRio', 'Rio Mahendra', 'riom', 'Backend', '\u26A1'],
];
async function main() {
  await getAuth(app).createUser({ uid: 'demoMura', email: 'demo@ixzt.test', password: 'demo123456', displayName: 'Mura', emailVerified: true });
  for (const [uid, name, username, bio, emoji] of people) {
    const pub = { userId: uid, xztId: 'XZT-' + (1000 + uid.length * 137), username, displayName: name, bio, avatarEmoji: emoji, discoverable: true, onlineStatus: 'ONLINE', directChatPermission: 'EVERYONE', createdAt: ago(9000), updatedAt: ago(90) };
    await db.doc('public_directory/' + uid).set(pub);
    await db.doc('usernames/' + username).set({ uid, userId: uid, username, createdAt: ago(9000) });
    const priv = { ...pub, email: uid === 'demoMura' ? 'demo@ixzt.test' : uid + '@ixzt.test' };
    if (uid === 'demoMura') priv.contactUids = ['uDimas', 'uSari', 'uRio'];
    await db.doc('users/' + uid).set(priv);
  }
  const chats = [
    ['cDimas', 'Dimas Pratama', 'DIRECT', ['demoMura', 'uDimas'], '\u{1F680}', 'Oke, build-nya udah ijo semua', 4, {}],
    ['cTim', 'Tim FISCHORIA', 'GROUP', ['demoMura', 'uSari', 'uRio'], '\u{1F41F}', 'Sari: sprite ikan baru udah masuk', 38, { ownerId: 'demoMura', adminUids: ['demoMura'] }],
    ['cSari', 'Sari Wulandari', 'DIRECT', ['demoMura', 'uSari'], '\u{1F3A8}', 'Warnanya biru bawaan aja ya', 190, {}],
    ['cCh', 'iXZT Updates', 'CHANNEL', ['demoMura', 'uRio'], '\u{1F4E3}', 'Versi 0.0.1.2 sudah rilis', 600, { publicChannel: true, channelHandle: 'ixztupdates', description: 'Kabar rilis iXZT', ownerId: 'uRio', adminUids: ['uRio'], onlyAdminsCanPost: true, verified: true, verifiedBadgeType: 'BLUE' }],
  ];
  for (const [id, title, chatType, memberUids, avatarEmoji, lastMessageText, min, extra] of chats) {
    await db.doc('chats/' + id).set({ title, chatType, memberUids, avatarEmoji, lastMessageText, lastMessageAt: ago(min), createdAt: ago(5000), updatedAt: ago(min), ownerId: memberUids[0], adminUids: [], ...extra });
  }
  const names = Object.fromEntries(people.map((p) => [p[0], p[1]]));
  const msgs = {
    cDimas: [['uDimas', 'Bro, PR-nya udah digabung semua?', 22], ['demoMura', 'Udah, tinggal nunggu CI', 19], ['uDimas', 'View-once sekarang aman kan?', 12], ['demoMura', 'Aman, media cuma bisa diambil sekali lewat server', 9], ['uDimas', 'Oke, build-nya udah ijo semua', 4]],
    cTim: [['uRio', 'Push notif udah jalan di HP gw', 55], ['demoMura', 'Mantap', 50], ['uSari', 'sprite ikan baru udah masuk', 38]],
    cSari: [['uSari', 'Tombolnya mau warna apa?', 200], ['uSari', 'Warnanya biru bawaan aja ya', 190]],
    cCh: [['uRio', 'Versi 0.0.1.2 sudah rilis: pesan terjadwal dan notifikasi push', 600]],
  };
  for (const [chatId, list] of Object.entries(msgs)) {
    const memberUids = chats.find((c) => c[0] === chatId)[3];
    let i = 0;
    for (const [authorUid, text, min] of list) {
      await db.doc(`chats/${chatId}/messages/m${i++}`).set({ chatId, authorUid, senderType: 'USER', senderName: names[authorUid], memberUids, messageType: 'TEXT', text, deliveryStatus: 'READ', readByUids: memberUids, createdAt: ago(min), updatedAt: ago(min) });
    }
  }
  await db.doc('stories/s1').set({ authorUid: 'uSari', authorName: 'Sari Wulandari', authorAvatarEmoji: '\u{1F3A8}', caption: 'Nyobain palet biru hari ini', backgroundPreset: 'VIOLET_GLASS', fontStyle: 'DISPLAY', viewerUids: [], active: true, expiresAtEpochMs: Date.now() + 86400000, createdAt: ago(75), updatedAt: ago(75) });
  const calls = [['k1', 'uDimas', 'demoMura', 'VOICE', 130], ['k2', 'demoMura', 'uSari', 'VIDEO', 1500]];
  for (const [id, callerUid, calleeUid, callType, min] of calls) {
    await db.doc('calls/' + id).set({ chatId: '', callerUid, calleeUid, callerName: names[callerUid], participantUids: [callerUid, calleeUid], callType, status: 'ENDED', createdAt: ago(min), updatedAt: ago(min) });
  }
  console.log('seeded');
}
main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
