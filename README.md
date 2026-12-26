# Strikebeam AR 4.0.0

## Local Wi-Fi

1. On each phone load the same HTTPS release once. Install the PWA if desired and open it in the browser or installed app you will actually use. Wait for **Offline ready** at login. The cache includes the game, both WASM paths and Pose Lite (about 27 MB total). Check a reload without internet before leaving coverage. Clearing site data or eviction requires a new download.
2. Keep Wi-Fi on and connect to the same private network. Allow local network and camera access. Use Local Wi-Fi directly from login, enter distinct callsigns and choose a primary and backup gun. No sign-in needed.
3. One player chooses Host Local Game and FFA or teams. Each additional player chooses Join Local Game. Generate a new offer for each guest. Scan the host QR on the guest, then scan the guest answer on the host and approve the name. Alternatively transfer the full SB4 codes privately both ways and import. Cancel and regenerate after a rejection or failed connection. Room IDs alone cannot join a game. Avoid isolated guest Wi-Fi, VPNs and routers that block local UDP or mDNS.
4. Start with 2–10 connected players (even for teams). Grant camera permission. In a clear area, select each consenting opponent's chip, center their distinct shirt and pair before firing. Re-pair after lighting changes. Avoid bystanders and matching outfits. The tracker samples up to two poses per frame. Losing the pose breaks the lock. Appearance can misidentify people and cannot authenticate a person.
5. Keep the host foregrounded through results, even after elimination. A temporary interruption allows 30 seconds after loss detection for the existing connection to recover. Explicit departure forfeits. Host departure or timeout aborts without rewards. No host migration or recovery across page reloads. Start a new room after results.

### Protocol and trust

No server or discovery service runs on a phone. Each guest and host exchange compressed SDP including gathered host candidates, with a random room ID and per-offer nonce. RTCPeerConnection uses an empty ICE server list. One ordered reliable channel carries clock probes, validated actions and revisioned snapshots. A second unordered channel with no retries relays sequenced aim and motion samples at about 10 Hz. Dots interpolate device orientation and view offsets, without absolute room coordinates. RTT is measured with application echo messages. Camera frames stay on-device.

The host checks the sender's channel, pairing, team, ammo, weapon timing, event freshness, shot sequence and aim data. Hits in an 80 ms host window resolve together, including draws. Modified clients can fabricate observations and a modified host can fabricate results. Local winner credits are 15 plus 2 per KO capped at 23, once per match per winning participant. Losses and draws pay zero. Credits last in page memory only. Shared account currency requires a trusted online authority.

### Build and checks

Run npm install, npm test and npm start with Node 22. scripts/offline.mjs installs locked offline dependencies, bundles the LAN client and verifies the model digest at build time. Set SB_POSE_FILE to an existing copy for builds without model download. Use HTTPS on phones. The separate server.js WebSocket route is for development.

- Passed lint, npm test and isolated Firebase Database emulator tests. No live rules or data changes.
- Offline Chromium UI with Werift loopback WebRTC replacing the browser peer implementation, real MediaPipe WASM and synthetic camera input from a pose photo. Two and four seat matches completed with matching results on host and guest. QR image exchange, code exchange, interrupted messaging and recovery passed. Ten seats connected and the host closed the lobby. No physical phones involved.
- Simulated FFA for 2, 4, 6 and 10 seats. Host tests for 20, 50, 100, 200 and 400 ms one-way delays with jitter, a dropped then retried event and duplication. These are logic tests, not radio or network benchmarks.
- Field checks still needed for native browser LAN ICE, router compatibility, phone cameras, real clothing, battery and large active matches.

## Existing online game and training

Errors are available at login and in Settings. Tap an alert to review up to 40 local entries. Check reports for private details before copying. No automatic error uploads.

New profiles start at 50 credits. Live wins pay 15 plus 2 per elimination (23 maximum), losses pay 3 plus 2 (9 maximum). Training pays 1 per five drones up to 4 plus 4 for winning. One-time challenges pay 5–25. Existing balances and XP are unchanged.
Open Live Shoot on phones in the same physical space. Use different accounts or guest sessions. Pick Create Server, choose public or private and select a format. Public rooms appear in the authenticated list. Private rooms use an eight-character invite. Play in a clear area with consenting friends. Avoid bystanders. Each device uses its own camera.

| Format | Seats | Win condition |
| --- | --- | --- |
| Solo FFA | Choose a limit of 2–10, start with at least 2 | Last individual standing |
| 1v1 | 2 | Eliminate the other player |
| 2v2 | 4 | Last team standing |
| 3v3 | 6 | Last team standing |
| 4v4 | 8 | Last team standing |
| 5v5 | 10 | Last team standing |

Wear distinct shirts. Open Camera & Pair, select each player's numbered chip, center the shirt and pair. Similar colors can cause false matches. Use the manual color tag option for distinct bright patches if pose tracking is unavailable. The host starts when everyone is ready. Team modes require both complete teams. Numbered seats alternate A/B and lock at start. A four-second countdown precedes combat. Eliminated players can watch until the last side wins. Team members share victory. A pill adds up to 25 HP and an injector up to 40 HP, once each with a shared six-second cooldown.

Use Solo Training for drone practice. Gameplay progress is local to this browser and profile. Online combat uses stock magazine and reload values, a per-gun class damage schedule and the selected gun's visuals. Select weapons before starting. The game disables mid-match swaps for live rooms. Training keeps weapon mods and swapping.

## Deployment and migration

1. The checked-in Firebase web configuration points at **caller-bf493** and **caller-bf493-default-rtdb** in asia-southeast1. Check any Vercel overrides against these IDs. Enable Google and Anonymous providers and authorize the actual Vercel domain in Authentication settings. Test with separate accounts.
2. Export the project's current Realtime Database rules and preserve a copy. Merge **rules.strikebeamV3** from [database.rules.json](firebase/database.rules.json) under the existing rules object. Merge the explicit callsign, accountType and updated child validators under **strikebeamV1/users/$uid** where the existing wildcard denies unknown children. Preserve all other entries. Review any broader ancestor grants. The included file uses the repository's previous V1 rules as its baseline. It is not a live export. Never overwrite unrelated live rules. Test the merged file with the emulator before publishing it in the Firebase console. With the CLI, only after confirming the merged file and deploying to the correct instance, use `firebase deploy --only database --project caller-bf493`. Read the published rules back to verify.
3. Existing V1 data remains intact. Old matches do not migrate across the protocol change. Finish old matches before rollout. The updated game creates new V3 rooms. No accounts, Firebase UIDs or saves need resetting. Room records expire logically in 30 minutes. Schedule removal of expired V3 records separately if needed. Disconnected players have a 30-second heartbeat window in the same session. Do not refresh the game mid-match. Before start the host leaving cancels the room. After start no host authority is needed and a departing host is eliminated normally.
4. Vercel uses the existing Git integration, `npm run build` and `dist`. Check /api/health for version 4.0.0 and ws false, /api/version, /api/firebase-config, /manifest.webmanifest, /sw.js, icons and the game. Online play uses Firebase, with no persistent WebSocket process on Vercel. Check Google and guest login on phones, create a private match, then repeat in public. Verify teammate protection, offline recovery, final results and PWA installation. A downloaded HTML file alone does not provide HTTPS, the PWA shell or version API.
5. For subsequent releases bump VERSION in game.js and the embedded rooms.js prefix, API versions, package version and the worker cache key together. Deploy first. Existing online clients poll every 45 seconds and check again on foreground or reconnect. Optionally set strikebeamV1/meta/version to the deployed version afterwards. Offline players cannot receive the gate until they reconnect. Use Android's Install button or browser menu, or Share → Add to Home Screen on iOS.
6. To roll back, restore the previous Vercel deployment and matching version metadata, revert the release commit, then restore the backed-up rules if required. Preserve V3 data for review. No production data migration script is required.

## Release checks

The quick start is `npm install`, `npm run lint`, then `npm test`. Run `npm start` for the local Express/WS path on port 3000. It uses process-local room state and opaque random reconnect credentials. Those session IDs are separate from Firebase identities. This local path is intended for trusted groups.

For emulator tests install `npm install --no-save firebase@10.14.1 @firebase/rules-unit-testing@3.0.4`. With Java and the Firebase CLI, run `firebase emulators:exec --only database --project demo-strikebeam "npm run test:rules"`. This uses loopback port 9022 and synthetic authenticated principals. Never target a live database with these tests. To regenerate only the new branch and profile child validators in the repository rules file run `node scripts/rules.mjs`.

- Retained the embedded client, all embedded render, weapon and game modules, MediaPipe, original account configuration, profile keys, Vercel configuration and mobile icons. Reviewed the package, lockfile, server, version, health, network and config APIs, manifest, worker and database rules. Game logic is shared between game.js and the beginning of the embedded rooms.js module. Build checks detect differences.
- Fixed the conflict between attachment installation and app installation, live drone simulation leakage, stale target streaks, overlapping pose selection, mobile control spacing, camera restart and update cleanup. Added Medium graphics, team indicators, alive counts, clock, kill/death results and camera switching in the lobby.
- Both transports check seat identity, room state, opponents, shot sequence, magazine, reload, cooldowns, elimination and healing. No multiplayer splash or headshot multiplier bypasses these checks. The Firebase rules constrain persistent transitions. The camera and aim evidence remain client-side. A compromised client can fabricate visibility. Matching uses appearance, not verified physical identity or real depth. Video and color samples are not stored in Firebase. Local progress is not an authoritative leaderboard.
- Local checks passed for build, syntax, worker simulation, 320 ordered shooter/target combinations, six formats, 36 weapons, simulated pose/mask checks, WebSocket 5v5 with reconnect, RTDB emulator 5v5 write permissions and four-client 2v2 synchronization. The emulator caught an incorrect magazine check on unrelated writes. The corrected rule accepts legal exits after firing.
- Physical phone tracking, Google OAuth, live Anonymous Auth, production Firebase permissions, device installation, long sessions, actual Android FPS, battery and unstable 4G remain field checks. No live database deployment is included in a Git push.
