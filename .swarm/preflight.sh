#!/usr/bin/env bash
# DuoShan checks: typecheck (app and worker), lint (including the sim purity
# boundary) and tests. A fresh worktree installs dependencies once.
set -e
cd "$(dirname "$0")/.."
[ -d node_modules ] || npm ci --no-audit --no-fund --silent
npm run check
