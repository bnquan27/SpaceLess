# Adding friends

## Sub-features

Send and accept a request from different accounts.

## How to get to it (user POV)

On Gợi ý kết bạn choose Kết bạn beside Thanh Binh. As Thanh Binh open Tổng quan → Lời mời and choose Chấp nhận.

## Driving it with GPUI

    node desktop/.agents/skills/verify/local.mjs social

Check invite.png, requests.png and friends.png in order. The driver reads the pending request and checks the sender’s friends after acceptance. Expect one friend named Quan QA on the recipient screen.

## Gotchas

The block journey intentionally removes this friendship after these checks.
