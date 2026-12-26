# Chat links

## Sub-features

Send a link, resolve its preview and follow the text link.

## How to get to it (user POV)

Open Studio → Tài liệu with Ctrl+K and type tai. Send https://example.org/video and click its preview card. After viewing the video, close it and click the underlined URL. Close the reopened player. Send https://example.org/broken and click its card.

## Driving it with GPUI

    node desktop/.agents/skills/verify/local.mjs media

Require link.png to show a sent message and the SpaceLess card. Require the video player in visit.png, the fallback card in ordinary.png and the Liên kết thử notice in browser.png. Check history.json from the other account for both URLs.

## Gotchas

The Worker fixture serves example.org metadata locally. The QA build intercepts browser launch. This verifies dispatch up to the browser boundary.
