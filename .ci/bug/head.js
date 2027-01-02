/** Report Bug (beta), taken from PR #27. Loaded by index.js. */
const functions = require("firebase-functions/v1");
const admin = require("firebase-admin");
const { getFirestore } = require("firebase-admin/firestore");
const getNamedDb = () => getFirestore(admin.app(), "ai-studio-android-ixzt-ed82b6d6-d029-425b-a64c-785477b25ada");

