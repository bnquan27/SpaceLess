# Account recovery

## Sub-features

Reach recovery from sign-in or either link scheme. Catch malformed email locally.

## How to get to it (user POV)

Choose Quên mật khẩu? or open a forgot-password link. Enter ban and submit.

## Driving it with GPUI

    node desktop/.agents/skills/verify/drive.mjs forgot
    node desktop/.agents/skills/verify/drive.mjs forgot-link
    node desktop/.agents/skills/verify/drive.mjs forgot-legacy

The first command presses Tab three times then Enter. The others pass spacelessapp://forgot-password and spacelessmembers://forgot-password at startup. For each, require Khôi phục mật khẩu, ban in input.png, then Email chưa đúng, ví dụ ban@example.com. with the address still editable. No email request should reach the API.

## Gotchas

Link arguments exercise desktop routing only. Browser and installer protocol registration need separate checks.
