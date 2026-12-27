---
name: verify
description: "Verify SpaceLess Windows GPUI flows for sign-in, registration, password recovery, profile changes, discovery, adding friends, blocking, chat links, image and video previews, screen sharing, whiteboard sync and Mochi voice assistant."
---

# Verify SpaceLess

Read the [feature map](features/README.md) and run from the repository root in an interactive Windows x64 session. Use Node 24.22+, Rust MSVC, Visual Studio C++ Build Tools and the Windows SDK. The separate web handoff pages have Playwright checks in docs/desktop-qa.md.

## Launch

Before each Rust build check the corresponding target with fastsh `du -sh desktop/target` or `du -sh server/cloudflare-api/target`. Above 10 GB clear stale Cargo artifacts first. Preserve unrelated files. Build once per source change.

    cd desktop
    cargo build --locked --features qa --bin spaceless
    cd ..

Authenticated runs also require the current Worker bundle in server/cloudflare-api/build. To rebuild with worker-build and the staging-screen esbuild dependencies installed, run `node server/cloudflare-api/build.mjs`. No deployment or staging credentials are needed.

For authenticated journeys use the following local tools. Override the defaults with absolute paths when working in a fresh checkout.

| Environment variable | Default | Contents |
| --- | --- | --- |
| SPACELESS_TEST_TOOLS | .tools/presence-qa/node_modules | miniflare 5, pg and ws |
| SPACELESS_PG_BIN | server/target/db-v1-1-verify/bin | PostgreSQL 17 with initdb and pg_ctl |
| SPACELESS_SFU | .tools/qa/livekit-sfu-1.13.11/livekit-server.exe | LiveKit server for call only |

## Doctor

    node desktop/.agents/skills/verify/drive.mjs doctor

Require a current build and both QA controls. Run Doctor before each command and again on failure. The authenticated driver also checks the binary and HTTP status before each desktop launch. Require Tổng quan and Studio on each *-home.png. Only viewer-home.png should have the first sign-in dialog in front of them. The signed-out driver requires a status probe and the expected editable form in before.png. Fail on a splash, network warning or unexpected user. Relaunch from scratch after any failure.

## Drive

Run the command for each relevant group once. Match the labels in every linked recipe. Keep the 1100 × 790 authenticated windows at QA scale 100. Never drive an existing instance.

    node desktop/.agents/skills/verify/drive.mjs login
    node desktop/.agents/skills/verify/local.mjs discovery
    node desktop/.agents/skills/verify/local.mjs social
    node desktop/.agents/skills/verify/local.mjs media
    node desktop/.agents/skills/verify/local.mjs call
    node desktop/.agents/skills/verify/local.mjs mochi

For Mochi also run these checks before building the QA executable. Apply the target-size check before each Cargo command. Run Doctor again after rebuilding.

    cd desktop
    cargo test --locked --features qa --bin spaceless -- mochi assistant::
    cd ../server/cloudflare-api
    cargo test --locked assistant::
    cd ../..

The mochi journey uses a loopback proxy to delay and reject only the token request. Compare hide-home.png, hidden.png, mochi-home.png, expanded.png, compact.png and unavailable.png. Require one request in mochi-starts.json. This verifies UI and error handling. Use the [Mochi cases](features/mochi.md) for speech, permissions and actions.

The first command illustrates signed-out validation. Run the remaining signed-out variants from their feature files. Only GET /api/v1/status succeeds on that fixture.

The other commands run server/cloudflare-api/verify-local.mjs with a fresh PostgreSQL cluster, migrations, local Miniflare Worker, R2 and two disposable users in Studio. Discovery adds three more accounts and backdates three channels in the disposable database. It starts with an unanswered interests dialog. Other journeys seed saved preferences so they open directly on the home screen. Each client signs in via GPUI with separate named pipes and empty QA directories. Social depends on a shared public channel. Media serves example.org responses locally and generates colors.mp4 with desktop/qa-media.ps1 when missing. Call uses a real local LiveKit server with loopback signaling and private ICE candidates. Allow local UDP. Both clients use synthetic devices. Share only the generated SpaceLess QA window selected by title and PID.

## Evidence

After each authenticated command exits, pass its printed directory to proof.py with Python 3 and Pillow. For example, the following checks the three reference runs from this checkout. Substitute the fresh paths for a new pass.

    python desktop/.agents/skills/verify/proof.py docs/qa/verify/auth-3VnjBY docs/qa/verify/auth-1s9Ifd docs/qa/verify/auth-eYVG8c

The checker validates persisted data, recorded frames and scratch cleanup. It samples the known fixture colors and pen coordinates at 100% scale. A theme or layout change needs visual review before updating those expectations.

Read the unique directory printed under docs/qa/verify after each run. Require exit 0 and visually compare each action with its result. A PASS line only confirms script assertions. For signed-out checks inspect run.json, before.png, intermediate frames and after.png. Require only status probes and no account files. For authenticated runs check the per-client JSON actions, discovery.json, social.json or history.json when applicable, and the mapped PNGs. Compare the receiver with the sender for shared state.

Use real controls and check persisted state alongside the UI. Restrict mocks to external boundaries. For dry runs inspect traffic and filesystem changes. Never include tokens, live credentials or raw SFU negotiation logs in a report.

## Cleanup

The final screenshot triggers quit. Allow each Node command to exit so its cleanup runs. The harness removes client data, stops the fixture window, provider, Worker and disposable PostgreSQL, and preserves evidence. After interruption verify ownership by PID and command line before stopping a child. Check the exact data path before using pg_ctl stop. Never stop by name or touch an existing database. Check that the recorded scratch paths are gone and the PNG and JSON evidence still exists.

## Helpers

drive.mjs handles signed-out inputs. local.mjs loads rooms.mjs in place of the desktop room test entry point. For call it replaces the test provider startup in memory with sfu.mjs. If the upstream test harness changes, inspect that integration before retrying. These modules are invoked by the commands above.
