import re, subprocess, time
PKG = "com.aistudio.ixzt.kmxvpq"

def adb(*a):
    return subprocess.run(["adb", *a], capture_output=True, timeout=120)

def shot(name):
    open(f"shots/{name}.png", "wb").write(adb("exec-out", "screencap", "-p").stdout)
    print("shot", name)

def dump(name):
    adb("shell", "rm", "-f", "/sdcard/u.xml")
    adb("shell", "uiautomator", "dump", "/sdcard/u.xml")
    x = adb("exec-out", "cat", "/sdcard/u.xml").stdout.decode("utf-8", "replace")
    open(f"shots/{name}.xml", "w").write(x)
    return x

def find(x, key):
    for node in re.findall(r"<node [^>]*>", x):
        vals = [m for m in re.findall(r'(?:text|content-desc|resource-id)="([^"]*)"', node)]
        if any(v == key or v == key.replace("&", "&amp;") for v in vals):
            a, b, c, d = map(int, re.search(r'bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"', node).groups())
            return (a + c) // 2, (b + d) // 2

def tap(key, wait=4, scrolls=4):
    for i in range(scrolls + 1):
        p = find(dump("last"), key)
        if p:
            adb("shell", "input", "tap", str(p[0]), str(p[1]))
            time.sleep(wait)
            return True
        adb("shell", "input", "swipe", "540", "1800", "540", "900", "300")
        time.sleep(2)
    print("NOT FOUND", key)
    shot("miss-" + re.sub(r"\W+", "-", key))
    return False

def start(demo):
    adb("shell", "am", "force-stop", PKG)
    extra = ["--ez", "demo", "true"] if demo else []
    adb("shell", "am", "start", "-W", "-n", PKG + "/com.example.MainActivity", *extra)

def dismiss():
    for _ in range(4):
        x = dump("last")
        p = find(x, "Wait") or find(x, "Selesai")
        if not p:
            return
        adb("shell", "input", "tap", str(p[0]), str(p[1]))
        time.sleep(5)

def back(wait=3):
    adb("shell", "input", "keyevent", "4")
    time.sleep(wait)

def step(name, key):
    if tap(key):
        shot(name)
        return True
    return False

adb("shell", "settings", "put", "global", "hide_error_dialogs", "1")
time.sleep(45)
print(adb("install", "-g", "-r", "app/build/outputs/apk/debug/app-debug.apk"))
start(False)
time.sleep(35)
shot("01-login")
start(True)
time.sleep(35)
dismiss()
shot("02-chats")
dump("02-chats")
if step("03-chat-room", "Dimas Pratama"):
    if step("04-chat-menu", "Opsi Chat"):
        back()
    back()
if step("05-chat-baru", "Pesan Baru"):
    back()
if step("06-grup", "Tim FISCHORIA"):
    back()
if step("07-channel", "iXZT Updates"):
    if step("08-info-channel", "Info Channel"):
        back()
    back()
for name, tab in [("09-panggilan", "tab_calls"), ("10-updates", "tab_updates"), ("11-pengaturan", "tab_settings")]:
    # tab tags are only exposed as ids on some builds, so fall back to the visible label
    label = {"tab_calls": "Calls", "tab_updates": "Updates", "tab_settings": "Settings"}[tab]
    step(name, tab if find(dump("last"), tab) else label)
pages = ["Akun & Keamanan", "Privasi & Ghost Mode", "Pengaturan Obrolan", "Studio Tampilan iOS 17",
         "Notifikasi Granular", "Penyimpanan & Data", "Bahasa Aplikasi & Daftar"]
for i, title in enumerate(pages, 12):
    start(True)
    time.sleep(12)
    dismiss()
    p = find(dump("last"), "Settings")
    if p:
        adb("shell", "input", "tap", str(p[0]), str(p[1]))
        time.sleep(3)
    step(f"{i}-{re.sub(r'[^A-Za-z0-9]+', '-', title).lower()}", title)
