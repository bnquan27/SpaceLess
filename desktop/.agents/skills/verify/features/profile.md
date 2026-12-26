# Profile changes

## Sub-features

Edit the full name and verify it persists across accounts.

## How to get to it (user POV)

Tài khoản → Cài đặt → Hồ sơ. Replace Họ và tên with Quan QA and choose Lưu hồ sơ.

## Driving it with GPUI

    node desktop/.agents/skills/verify/local.mjs social

Compare profile.png with saved.png for the new initials and save confirmation. Require social.json to contain the saved name and requests.png to display it to Thanh Binh.

## Gotchas

The fixture signs in by username. Changing the full name leaves the login identifier intact.
