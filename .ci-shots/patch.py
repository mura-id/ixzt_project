import pathlib, re
root = pathlib.Path("app/src/main")
java = root / "java/com/example"
(java / "ShotsEnv.kt").write_text('''package com.example

import android.content.Context
import android.content.Intent
import com.google.firebase.Firebase
import com.google.firebase.auth.auth
import com.google.firebase.firestore.FirebaseFirestore
import com.google.firebase.storage.storage

object ShotsEnv {
    private var wired = false
    fun init(context: Context, intent: Intent?) {
        if (!wired) {
            wired = true
            Firebase.auth.useEmulator("10.0.2.2", 9099)
            FirebaseFirestore.getInstance(context.getString(R.string.firestore_database_id)).useEmulator("10.0.2.2", 8085)
            Firebase.storage.useEmulator("10.0.2.2", 9199)
        }
        if (intent?.getBooleanExtra("demo", false) == true) {
            Firebase.auth.signInWithEmailAndPassword("demo@ixzt.test", "demo123456")
        }
    }
}
''')
main = java / "MainActivity.kt"
t = main.read_text()
old = "configureAppCheck(this, intent)\n        pendingDeepLinkFlow.value"
assert old in t
t = t.replace(old, "configureAppCheck(this, intent)\n        ShotsEnv.init(this, intent)\n        pendingDeepLinkFlow.value", 1)
main.write_text(t)
for f in java.rglob("*.kt"):
    s = f.read_text()
    n = s.replace("addFlags(WindowManager.LayoutParams.FLAG_SECURE)", "addFlags(0)")
    if n != s:
        f.write_text(n)
(root / "res/xml/network_security_config.xml").write_text(
    '<?xml version="1.0" encoding="utf-8"?>\n<network-security-config>\n    <base-config cleartextTrafficPermitted="true" />\n</network-security-config>\n')
