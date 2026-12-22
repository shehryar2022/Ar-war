# Ar-war

Strikebeam AR is a mobile camera game with 36 weapons, a gunsmith, solo drone battles and two-player Live Duel.

## Host the game

Deploy using `npm run build` with output directory `dist` (configured in [vercel.json](vercel.json)). Static Vercel deployments report `ws: false` on `/api/health` and automatically use Firebase Realtime Database as the active multiplayer transport. Running `npm start` (`server.js`) runs an Express + WebSocket server (`ws: true`) with in-memory authoritative combat validation, session tokens, and shot-ID deduplication. Always open over HTTPS in a current mobile browser so rear camera access works.

## Firebase setup

1. Open the [caller-bf493 project](https://console.firebase.google.com/project/caller-bf493/overview). In Authentication, enable Google and Anonymous sign-in. Choose a support email for Google. Under Settings → Authorized domains add the exact Vercel host (without https:// or a path). Open in a regular browser and allow sign-in popups.
2. Back up existing Realtime Database rules. Merge only the `strikebeamV1` entry under `rules` from [database.rules.json](firebase/database.rules.json) into the existing `rules` object. Keep all unrelated entries. Review any broader parent grants, which can override this branch’s restrictions. Test in the simulator before publishing. Do not set public read or write access.
3. Use two separate phones with internet access. If API key restrictions are enabled, check that the deployed origin is permitted. Firebase web settings are embedded in the HTML. Keep service account credentials out of this repo.

## Play a friend

1. On each phone choose **Continue with Google** (use different Google accounts) or **Play as guest**. Choose a weapon, then select **Live Duel → Create room**. Share the invite or eight-character code privately. On the other phone use **Live Duel → Join**.
2. Allow rear camera access when Live Duel opens. Once both players have joined, tap **Pair cameras** on each phone. Play in a clear space with one consenting friend and no bystanders. Wear different, solid-color tops. Center the reticle on the other shirt with shoulders and waist visible. Each player taps **Pair shirt**. Hold still for the countdown.
3. AUTO fires after three consecutive aim matches on a visible shirt. Tap AUTO to switch to manual fire. Color tag mode requires manual fire. The pill restores up to 25 HP and the injector up to 40 HP. Each is single-use with a shared six-second cooldown. At zero HP the other player wins. Leaving during play forfeits the match. A lost connection can cause a forfeit after about 25 seconds.

## Login and progress

Google opens a Firebase sign-in popup. Guest enters the lobby locally and signs in anonymously on first room access. Sessions last until sign-out or page reload. Use Settings → Sign out to change players. Progress stays in this browser, separate for each Google UID and the original guest profile. Only your game callsign is used as a display name in rooms. Each phone shows its own camera feed, so players must be physically together.

## Limits and privacy

- Friends mode loads Firebase and MediaPipe online. Camera processing stays on the device. The normal detector checks one pose, foreground at the reticle and shirt color. **Use color tag** is an optional color-only fallback for a distinctive bright patch. Similar colors, occlusion or changes in lighting can cause false or missed hits. Neither method verifies identity.
- Firebase stores room codes, anonymous IDs, player aliases, weapon IDs, timestamps and match state under `strikebeamV1/rooms`. Rooms stop accepting gameplay after 30 minutes. Records remain until the project owner removes them. Schedule cleanup of expired records before large-scale use.
- Designed for trusted friends. The client reports visibility. Database rules constrain game actions but cannot prove a real camera hit. Duel damage and hit intervals are balanced by weapon class.
- Smoke-test on two phones after configuring Firebase. Check that an empty frame causes no damage, healing synchronizes, and both screens agree on the winner.
