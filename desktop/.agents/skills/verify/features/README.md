# SpaceLess desktop verification map

Run the [launch and doctor](../SKILL.md) from the repository root. Each command starts an isolated journey. Authenticated groups share steps within one run. Check every entry listed for the feature, including both link schemes where supported.

| Journey | What proves it |
| --- | --- |
| [Sign-in validation](login.md) | Both missing fields get specific errors |
| [Registration](signup.md) | The registration form identifies missing data |
| [Account recovery](forgot.md) | An invalid address stays editable and gets an error |
| [Reset link](reset.md) | Typing a new password updates the strength guidance |
| [Profile changes](profile.md) | `social` — Edit the full name and verify it persists across accounts. |
| [Discovery](discovery.md) | `discovery`, `listing` and `social` — Join a suggested channel and find another member of a public channel. |
| [Adding friends](friends.md) | `social` — Send and accept a request from different accounts. |
| [Blocking a user](blocking.md) | `social` — Block a friend and verify removal from the friend list. |
| [Chat links](links.md) | `media` — Send a link, resolve its preview and follow the text link. |
| [Image preview](image.md) | `media` — Open a received attachment in the full image viewer and return to chat. |
| [Video preview](video.md) | `media` — Play a linked video in chat and dismiss the player. |
| [Screen sharing](share.md) | `call` — Share one application window with a second participant and stop sharing. |
| [Whiteboard](board.md) | `call` — Draw a stroke and verify a second client receives it. |
| [Mochi](mochi.md) | `mochi` — Check launcher visibility and session controls locally. Use staging for transcript edits, remembered phrases, voice and tools. |

Run each authenticated group once and inspect all its linked recipes. The first four journeys use only the status fixture. The remaining ten use a disposable Worker and signed-in clients. Mochi also requires staging for live Gemini checks. Missing fixtures, absent controls or mismatched results fail a journey. Record the reason in Gotchas.
