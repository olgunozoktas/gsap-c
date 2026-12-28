#!/usr/bin/env bash
set -euo pipefail

# Zero-Node.js / Zero-npm reproducible GitHub Pages publisher.
# Builds the clean static bundle via scripts/build-docs.sh and pushes an orphan gh-pages branch.

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
REMOTE="${1:-origin}"
STAGE_DIR="$(mktemp -d)"
trap 'rm -rf "$STAGE_DIR"' EXIT

"$ROOT_DIR/scripts/check-supply-chain.sh"
"$ROOT_DIR/scripts/build-docs.sh" "$STAGE_DIR"

REMOTE_URL="$(git -C "$ROOT_DIR" remote get-url "$REMOTE")"

git -C "$STAGE_DIR" init -b gh-pages >/dev/null
git -C "$STAGE_DIR" add -A
git -C "$STAGE_DIR" commit -m "docs: publish GSAP-C documentation (zero-Node.js build)" >/dev/null
git -C "$STAGE_DIR" remote add "$REMOTE" "$REMOTE_URL"
git -C "$STAGE_DIR" push -f "$REMOTE" gh-pages

echo "Published GitHub Pages cleanly via zero-Node.js pipeline."
