# Image preview

## Sub-features

Open a received attachment in the full image viewer and return to chat.

## How to get to it (user POV)

In Studio → Tài liệu click the image sent by Thanh Binh. Press Escape.

## Driving it with GPUI

    node desktop/.agents/skills/verify/local.mjs media

Compare room.png and image.png. Require poster.png, the full loop logo and the download icon in the top right of the viewer. The composer must accept the next message in link.png.

## Gotchas

The sender uses a signed upload into local R2. A thumbnail alone does not establish viewer success.
