# Windows voice connection measurements

The goal is to reduce the time to join or switch voice rooms and preserve actionable failures. The checks use two real disposable staging accounts in separate Windows desktop release processes. Both processes use native authentication and IPC.

The baseline tree is identical to main at 39eb064. Application identifiers differ between sender and receiver so the desktop single-instance mutex permits both apps. Each trial starts a fresh receiver process and WebView2 profile. The sender publishes a synthetic microphone tone before the receiver joins. The receiver uses its normal media environment.

The benchmark alternates baseline and candidate order. It measures the real room click, or switch confirmation, through connected controls and progressing decoded remote audio. Audio evidence includes increasing RTP sample counts, positive audio energy and an unmuted media element whose playback time advances. Polling adds up to approximately 50 ms. Physical speaker output is outside the measurement.

## Findings and changes

The diagnostic trace identified approximately 0.6 seconds inside the first native RTCPeerConnection constructor. A separate fresh-process probe found certificate generation performs the same synchronous initialization. Preparing a certificate after authenticated workspace data arrives moves that initialization ahead of the room click. The candidate also loads the SDK then. Preparation requests no microphone access, room grant or media connection. Initialization can briefly occupy the WebView2 UI thread after login. The workspace retains a ready certificate through failed or superseded grants and hands it out once when the current intent calls `Room.connect()`. Media connections proceed with SDK defaults whenever a ready certificate is unavailable. The workspace prepares a replacement after the transition, retries failed generation if a completed transition requested a replacement, and ignores late results from superseded preparation attempts.

The diagnostic switch spent approximately 1.3 seconds waiting for the previous-room DELETE. The replacement POST already revokes the previous server identity before issuing a new token. The candidate delegates successful replacement to that endpoint. Failed or superseded operations still clean up known identities by exact session ID. The server revocation barrier remains part of the measured replacement POST.

The first attempted optimization generated the certificate after dispatching the grant request. Its repeat measurement showed overlapping ranges and no measurable first-join improvement. The final candidate prepares earlier. The earlier trial also shows that removing the DELETE round trip alone produces a small change compared with provider and network variability.

Initial SDK failures now report a safe reason before cleanup completes. Disconnected events during an initial attempt leave error ownership with connect(). SDK errors retain an allowlisted reason in Error.cause. Backend UNAVAILABLE no longer attributes every failure to LiveKit configuration.

## Evidence

Raw measurements include executable hashes, per-attempt traces, selected transport protocols and candidate types, failures and successful audio evidence. JWTs, credentials, network addresses and SDP are excluded.

- [Initial diagnostic](qa/native-voice-join/diagnostic.json) records phase attribution.
- [Initial optimization](qa/native-voice-join/direct-final/result.json) records the overlapping result and native room isolation check.
- [Prepared candidate](qa/native-voice-join/prepared/result.json) records the final alternating comparison.
- [UDP-disabled check](qa/native-voice-join/tcp-relay/result.json) records a scoped WebView2 network policy trial.

The WebView2 disable_non_proxied_udp flag did not prevent UDP selection. Its failed validation is preserved in tcp-policy-ineffective.json. The relay check therefore requires relay ICE and retains only TURN TCP and TLS server URLs inside the QA observer. Successful trials must show a TCP or TLS client first hop. This check has one trial per build and supports a relay-connectivity conclusion only. Actual firewall restrictions remain untested.

One preliminary run had a sender microphone setup timeout. The driver then gained an explicit wait for the new connection event before enabling the sender microphone. That failed run is preserved in [preliminary results](qa/native-voice-join/direct/result.json). The diagnostic fixture initially failed cleanup because its helper referenced a table dropped by migration 0005. The helper was corrected and the exact fixture was recovered with zero remaining users, rooms, voice sessions or media jobs.

Room isolation checks exchange chat, share a drawing, move the receiver to the other room, verify separate history and whiteboards, and query authoritative session assignments. Hook regression checks cover delayed cleanup, initial errors, established disconnect, A to B to C, failed replacement and a lost grant response. A lost response can leave an unknown issued grant until server expiry or subsequent replacement. The client sends no automatic grant retry.

The independent source review reached the backend revocation and certificate-ordering checks before its service quota ended. A manual review and runtime checks complete the evidence in this PR.

## Reproduce

Install the existing QA dependencies in .tools/qa. The fixture helper reads the local staging database settings and CA file and checks the configured staging hostname. It creates and cleans only its disposable accounts, channel and private rooms.

Build release binaries from the same Rust source and separate frontend distributions. Override the Tauri identifier with app.spaceless.voiceqa.sender for the sender and app.spaceless.voiceqa.receiver for both measured receivers. Keep the API set to the staging URL. The sender and receiver identifiers must differ. Pass the configuration overrides to `npm run desktop:build -- --no-bundle --config <path>`.

Run from the repository root on an unlocked Windows desktop.

```powershell
node scripts/qa/measure-desktop-voice.mjs --exe BASELINE.exe --peer-exe SENDER.exe --candidate-exe CANDIDATE.exe --iterations 5 --network direct --check-room-isolation --output docs/qa/native-voice-join/prepared
node scripts/qa/measure-desktop-voice.mjs --exe BASELINE.exe --peer-exe SENDER.exe --candidate-exe CANDIDATE.exe --iterations 1 --network tcp-only --output docs/qa/native-voice-join/tcp-relay
node scripts/qa/measure-desktop-voice.mjs --exe AFTER_RECEIVER.exe --peer-exe AFTER_SENDER.exe --iterations 3 --network tcp-only --relay-switch-peer --output docs/qa/native-voice-join/tcp-relay-peer-switch
node scripts/qa/verify-voice-join-errors.mjs
```

SPACELESS_QA_CHROMIUM_EXE can select an installed Chromium browser for the hook regression. The native benchmark attaches only to verified loopback WebView2 listeners owned by its launched processes. It closes its apps and removes their temporary profiles. Its result records a non-secret fixture marker for scoped recovery if cleanup fails.

## Final direct-network results

First-join audio readiness improved by 568 ms at the median, approximately 32%. Both builds completed all ten measured joins and switches. These timings were recorded on the original PR revision with native Windows release builds on one Windows/WebView2 host and one local network route. The measurements describe that configuration. Field reliability and performance across different networks need separate measurements.

| Build | Flow | Successes | UI median s | Audio median s | Audio range s | Audio P95 s |
| --- | --- | --- | --- | --- | --- | --- |
| baseline | first_join | 5 | 1.651 | 1.770 | 1.755 to 1.835 | 1.835 |
| baseline | switch | 5 | 2.382 | 2.526 | 2.462 to 2.667 | 2.667 |
| candidate | first_join | 5 | 1.083 | 1.202 | 1.082 to 1.289 | 1.289 |
| candidate | switch | 5 | 2.226 | 2.361 | 2.252 to 2.975 | 2.975 |

P95 is the nearest-rank value and equals the maximum with five trials. The first-join ranges are separated. The switch ranges overlap, and its median change is smaller than candidate variability, so the switch speed result is inconclusive. Server revocation still dominates that path. Preparation moves native initialization to authenticated workspace startup and does not reduce that initialization cost.

The first forced-relay run incorrectly required candidateType=relay before reading relayProtocol. WebView2 reported candidateType=prflx with relayProtocol=tls and progressing audio. The validator now prioritizes relayProtocol for every selected local candidate. The classification failure is preserved in tcp-relay-classification.json.


A forced-relay trial reached TLS audio in both builds but timed out enabling the sender microphone after its room switch. This remains an unresolved sender issue in the baseline build. The receiver switch check restarts the sender in the destination room to provide a stable source, and continues to measure the same receiver process across rooms. The earlier timeout is preserved in tcp-sender-timeout.json. This check does not establish microphone restart reliability.
The final forced-relay check passed first join and receiver switching in both builds. All four selected client transports reported relayProtocol=tls with progressing remote audio. Disposable fixtures and owned desktop processes were cleaned up.
