#!/usr/bin/env bash
set -u
S="$(dirname "$0")"
npx firebase emulators:start --only auth,firestore,storage --project gen-lang-client-0067155331 > shots/emulators.log 2>&1 &
EMU=$!
for i in $(seq 1 60); do grep -q 'All emulators ready' shots/emulators.log && break; sleep 3; done
NODE_PATH="$PWD/functions/node_modules" node "$S/seed.js" || exit 1
python3 "$S/drive.py"
RC=$?
adb logcat -d | grep -E 'PERMISSION_DENIED|FATAL EXCEPTION|AndroidRuntime' | head -80 > shots/logcat.txt
kill $EMU
exit $RC
