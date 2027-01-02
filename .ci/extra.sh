# Report Bug (beta): take PR #27 as is, then apply the fixes in bug/
git diff refs/remotes/pr/27~1 refs/remotes/pr/27 -- .env.example app firestore.rules | git apply --index
{ cat "$RUNNER_TEMP/ci/bug/head.js"; git show refs/remotes/pr/27:functions/index.js | sed -n '/^\/\/ Report Bug (beta):/,$p'; } > functions/bugReport.js
git add functions/bugReport.js
git apply --index "$RUNNER_TEMP"/ci/bug/*.diff
