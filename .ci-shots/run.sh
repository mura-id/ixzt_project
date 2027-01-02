#!/usr/bin/env bash
set -u
S="$(dirname "$0")"
node -e 'const f=require("fs");const c=JSON.parse(f.readFileSync("firebase.json"));c.emulators.auth={host:"127.0.0.1",port:9099};f.writeFileSync("firebase.json",JSON.stringify(c))'
npx firebase emulators:start --only auth,firestore,storage --project gen-lang-client-0067155331 > shots/emulators.log 2>&1 &
EMU=$!
for i in $(seq 1 60); do grep -q 'All emulators ready' shots/emulators.log && break; sleep 3; done
NODE_PATH="$PWD/functions/node_modules" node "$S/seed.js" > shots/seed.log 2>&1 || { tail -20 shots/seed.log; exit 1; }
python3 "$S/drive.py" 2>&1 | tee shots/drive.log
adb logcat -d | grep -E 'PERMISSION_DENIED|FATAL EXCEPTION|AndroidRuntime' | head -80 > shots/logcat.txt
kill $EMU
