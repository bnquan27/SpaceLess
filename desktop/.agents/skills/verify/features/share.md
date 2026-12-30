# Screen sharing

## Sub-features

Share one application window with a second participant and stop sharing.

## How to get to it (user POV)

Both accounts join Studio → Học nhóm. Minh An chooses Chia sẻ → Cửa sổ, selects the SpaceLess QA window and starts sharing without audio. Stop from the call toolbar.

## Driving it with GPUI

    node desktop/.agents/skills/verify/local.mjs call

Require both people in the call, a matching window in picker.png and a live local share in live.png. Compare watch.png and motion.png on the guest for the changing fixture. Verify the stream disappears in stopped.png and guestStopped.png. Check that both clients show the entire fixture above the toolbar. Color samples establish motion only.

## Gotchas

Never select a personal window or the desktop. A local preview or a connected voice room alone fails this check.
