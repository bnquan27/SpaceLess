---
name: verify
description: Verify the SpaceLess Windows desktop Mochi assistant and its Gemini Live tools.
---

# Verify SpaceLess

Read the [feature map](features/README.md) and work from the repository root in an interactive Windows x64 session.

## Launch

Use Node 24.22+, Rust MSVC, Visual Studio C++ Build Tools and Windows SDK. Before each Cargo build check the target size and remove stale build artifacts above 10 GB.

    cd desktop
    cargo test --locked --features qa --bin spaceless -- mochi assistant::
    cargo build --locked --features qa --bin spaceless
    cd ../server/cloudflare-api
    cargo test --locked assistant::
    npm ci --prefix staging-screen --ignore-scripts
    node build.mjs
    node --test staging-screen/check-entry.mjs
    cd ../..

Install worker-build 0.9.0 and the wasm32-unknown-unknown target for packaging. Set SPACELESS_PG_BIN to a PostgreSQL 17 bin directory and SPACELESS_TEST_TOOLS to a node_modules directory with miniflare 5, pg and ws.

## Doctor

    node desktop/.agents/skills/verify/local.mjs doctor

Run before each drive and again after failure. Check the binary and both QA controls. The driver checks the local Worker and proxy before launching clients.

## Drive

    node desktop/.agents/skills/verify/local.mjs mochi

The driver loads rooms.mjs through the disposable local Worker harness. The assistant endpoint is deliberately unavailable. Inspect the printed evidence directory per [Mochi](features/mochi.md). Check both home views for the test account before accepting results. Never use personal data or log live transcripts or credentials.

## Cleanup

Allow clients to exit and the driver to remove client data, the temporary database and the local Worker. Preserve evidence. Run the following with the printed directory.

    python desktop/.agents/skills/verify/proof.py <evidence-directory>

Use Python 3 with Pillow. Check the launcher and panel screenshots visually in addition to the automatic assertions.
