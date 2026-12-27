# Blocking a user

## Sub-features

Block a friend and verify removal from the friend list.

## How to get to it (user POV)

In Tổng quan open the profile icon beside Quan QA. Choose Thao tác khác → Chặn… and confirm Chặn.

## Driving it with GPUI

    node desktop/.agents/skills/verify/local.mjs social

Check card.png, choice.png and confirm.png for the intended user. Require Đã chặn (1) and Bạn bè (0) in blocked.png. The driver verifies the exact blocked ID and empty friends list in bootstrap.

## Gotchas

The initial confirmation focus is Hủy. Inspect the confirmation before interpreting a closed dialog as success.
