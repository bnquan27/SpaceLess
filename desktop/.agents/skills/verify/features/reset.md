# Reset password guidance

## Sub-features

Open a reset link and see password strength change as you type.

## How to get to it (user POV)

Open the reset link from a recovery email and type a new password without saving it.

## Driving it with GPUI

    node desktop/.agents/skills/verify/drive.mjs reset
    node desktop/.agents/skills/verify/drive.mjs reset-legacy

Both schemes use reset-password/ followed by 32 copies of ab. Check before.png for Đặt mật khẩu mới. After typing the randomly generated eight-character value, require masked input, Trung bình and guidance that the password qualifies. Check that no reset request was sent.

## Gotchas

The token is syntactically valid and has no backing account. A request to verify a successful reset needs a real disposable token. Do not put a live token in the recorded arguments.
