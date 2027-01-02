# Firebase setup

`app/google-services.json` is not committed any more.

- Local build: download it from Firebase Console > Project settings > your Android app and put it in `app/`.
- CI: store the whole file content in the repository secret `GOOGLE_SERVICES_JSON`.
- `app/google-services.example.json` only shows the expected shape.

## Owner steps (cannot be done from the code)

1. The old file is still in git history. In Google Cloud Console > APIs & Services > Credentials,
   restrict the Android key to package `com.aistudio.ixzt.kmxvpq` plus your SHA-1 fingerprints,
   then rotate it. Test sign-in afterwards if you also restrict the key by API.
2. Put the release SHA-256 in `hosting/.well-known/assetlinks.json`.
3. `firebase deploy --only firestore,storage,functions,hosting` (functions need the Blaze plan).
4. Deploy rules and release the app together: the new rules reject messages sent by old app versions.
