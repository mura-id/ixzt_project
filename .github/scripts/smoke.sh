#!/usr/bin/env bash
# Install the debug APK, open the app, and keep a screenshot plus any crash log.
set -u
PKG=com.aistudio.ixzt.kmxvpq
mkdir -p out
adb install -r app/build/outputs/apk/debug/app-debug.apk || exit 1
adb logcat -c
adb shell am start -W -n "$PKG/com.example.MainActivity" | tee out/launch.txt
sleep 40
adb exec-out screencap -p > out/screen-launch.png
adb logcat -d -b crash > out/crash.txt
if ! adb shell pidof "$PKG" >/dev/null; then
  echo "APP NOT RUNNING" >> out/crash.txt
  exit 1
fi
! grep -q "$PKG" out/crash.txt
