#!/usr/bin/env bash
# 只測「案件管理、追蹤事項」（v3.7）
set -euo pipefail
cd "$(dirname "$0")/.."
cp "app/審勘文件管理.html" shell/app.html
(cd shell && go build -o /tmp/fire-dev .)
export E2E_WORK=/tmp/fire-cases FIRE_BIN=/tmp/fire-dev
rm -rf "$E2E_WORK"
python3 tests/make_fixtures.py "$E2E_WORK" "app/審勘文件管理.html" >/dev/null
NODE_PATH="$(npm root -g)" node tests/cases.js
