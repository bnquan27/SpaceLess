# Whiteboard

## Sub-features

Draw a stroke and verify a second client receives it.

## How to get to it (user POV)

From Học nhóm choose the board icon in the header. Use Bút to draw a horizontal line. Open the same board as Thanh Binh.

## Driving it with GPUI

    node desktop/.agents/skills/verify/local.mjs call

Compare board.png and drawn.png with received.png. Require a blank starting canvas and the same black stroke on both clients. The guest opens the board after the host draws. This checks delivery of an existing stroke. The guest must not draw.

## Gotchas

Look for the two distinct identities. A local stroke alone cannot establish synchronization.
