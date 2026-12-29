# Registration

## Sub-features

Open the account form and check required fields on an empty submission.

## How to get to it (user POV)

Choose Tạo tài khoản on Đăng nhập, then submit without filling the form.

## Driving it with GPUI

    node desktop/.agents/skills/verify/drive.mjs signup

From username focus, Shift+Tab and Enter open registration. Check form.png for Tạo tài khoản and Họ và tên. After the second Enter, require errors for username, full name, email, phone, birth date, password and confirmation in after.png. No registration request should appear in run.json.

## Gotchas

A compact window may hide lower fields. Only claim validation for visible errors. Missing fields in the initial form indicate a navigation failure.
