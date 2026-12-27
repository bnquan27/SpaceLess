# Sign-in validation

## Sub-features

Check required username and password feedback before any credentials leave the client.

## How to get to it (user POV)

Start signed out. Leave both fields empty on Đăng nhập and press Enter.

## Driving it with GPUI

    node desktop/.agents/skills/verify/drive.mjs login

Confirm before.png shows Tên đăng nhập and Mật khẩu with no errors. After Enter, require Nhập tên đăng nhập. and Nhập mật khẩu. on the same form. Check run.json for status requests only.

## Gotchas

A network error or server rejection fails this local validation check. Do not supply a saved session.
