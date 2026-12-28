#!/usr/bin/env bash
set -euo pipefail
node check-credentials.mjs
node --test ../../desktop/check-workspace-layout.mjs
if ! command -v rustup >/dev/null 2>&1; then
  curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal
fi
source "$HOME/.cargo/env"
rustup target add wasm32-unknown-unknown
cargo install worker-build --version 0.9.0 --locked
npm ci --prefix staging-screen --ignore-scripts
node --test staging-screen/check-google-chat.mjs staging-screen/check-browser.mjs staging-screen/check-sqlite-cache.mjs
node build.mjs
node --test staging-screen/check-entry.mjs
