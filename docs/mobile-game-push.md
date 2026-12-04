# Native mobile game notifications

The schema migration and `notify-mobile` Edge Function are deployed on the verified
Playza production project `hunnsvaodzptrvvdnrva`. Android Firebase configuration and a matching server service account were supplied.
The two-hour reminder migration and database Vault settings were applied on
December 4, 2026. The user saved Edge Function environment secrets through the dashboard after
the local CLI account received HTTP 403 on secret management. An authenticated
probe with a nonexistent notification returned 404 (rather than configuration
503 or authentication 401); an invalid-secret probe returned 401. The supplied
local service-account credential passed an FCM validation-only request (HTTP 200),
without delivering a notification. These checks do not validate the full contents
of the remote Firebase secret or real phone delivery.
Actual phone delivery is **not yet verified on a physical device**.

Android release `1.0.3+4` was built with matching native Firebase configuration
and its signing certificate matches the previous release.

The Flutter project is in the sibling workspace `../playza app/playza_app`.
The website changes in this repository connect its existing notification controls
to the Flutter `PlayzaPush` bridge. Browser Web Push keeps its existing path.

## Behavior

- Existing game publication rules decide when an announcement is created. With
  payment approval enabled, this happens when the organizer's payment is approved.
- Existing sport-following, blocks and game notification preferences still choose
  recipients. Private games are not broadcast. The existing announcement code's
  recipient limit is unchanged.
- Game alerts include the sport, title, Cairo date/time, venue, area and location,
  and retain the `/games/<id>` link.
- Native tokens are associated with the authenticated account through restricted
  RPCs. The device stores notification opt-out, refreshes registrations and
  invalidates its token on sign-out. Online sign-out also removes the server row
  before destroying the session. Offline FCM invalidation may fail and is retried
  on the next session/focus; do not promise instant revocation while offline.
- The backend sends an FCM **notification + data** message. Android/APNs displays
  it while the app is in the background or terminated; tapping it opens that game.
  Foreground notifications use the existing in-app UI.
- User push settings and quiet hours are checked before dispatch and again in the
  function. An expired FCM registration is removed after `UNREGISTERED`.

## Automatic kickoff reminders

Prepared in `supabase/migrations/20261203170315_two_hour_game_reminders.sql`.
**Applied on production on December 4, 2026.** The connected Supabase tool
confirmed the active every-minute job and denied public execution of the reminder
function. Database Vault contains the mobile dispatch URL and webhook secret.
The Edge Function accepts the matching webhook secret and has Firebase settings
present. Recent scheduled runs succeeded. No devices were registered at the
latest check, so end-to-end delivery remains pending.

- Run the existing `playza-upcoming-reminders` job every minute. Eligible signed-in
  participants receive one reminder around two hours before kickoff (normally
  119–120 minutes; a 15-minute catch-up window handles brief scheduler downtime).
- Use the participant's account ID, exclude guests, waitlisted players, opt-outs,
  and games outside `open`/`full`, and serialize job runs to prevent duplicates.
- Link directly to the game and preserve reminder wording through announcement
  enrichment. Existing new-game publication/approval rules are unchanged.
- Academy-session reminder behavior remains unchanged.
- The migration was applied explicitly through the connected Supabase tool;
  unrelated pending migrations were not pushed.
- Native delivery still requires all Firebase and Vault setup below, a configured
  mobile build, notification permission, and real-device delivery verification.

Local regression checks: `node scripts/check-two-hour-reminders.mjs` and
`node scripts/check-mobile-game-push.mjs`.

## Firebase setup

1. Create a Firebase project, then register these existing app identifiers:
   - Android: `com.playza.playza_app`.
   - iOS: `com.playza.playzaApp`.
2. Download Android `google-services.json` into the Flutter project's
   `android/app/google-services.json`. Gradle applies the Google Services plugin
   when that file exists. Native configuration is required for delivery before
   Flutter starts; Dart-only configuration is insufficient for that case.
3. Download iOS `GoogleService-Info.plist`, add it to the Runner target in Xcode
   (including Copy Bundle Resources), and upload an APNs authentication key to
   Firebase Cloud Messaging. Enable automatic signing with the correct Apple team.
   The project includes push entitlements and remote-notification background mode;
   Firebase dependencies require iOS 15+ and Android API 24+.
4. Enable the Firebase Cloud Messaging HTTP v1 API. Create a server service account
   with permission to send FCM messages and download its JSON key. Keep this key
   outside the repository and mobile build; only the public app config files
   belong in the app.

## Backend deployment

The production browser client was inspected and confirmed to use
`hunnsvaodzptrvvdnrva`. The migration and function were deployed there, and live
checks verified token-table permissions, trigger installation and rejection of
unauthenticated requests. `.env.local` and the CLI link still reference older
projects: use an explicit project ref for follow-up commands.

The token table intentionally has no client RLS policies: clients cannot read it
and can only register/remove their device through authenticated RPCs. The advisor's
informational `rls_enabled_no_policy` finding is expected for this server-only table.

1. Already applied on production: `supabase/migrations/20261201101513_mobile_game_push.sql`. For another environment, apply it to that project
   and record it in migration history with your normal deployment workflow. Its
   timestamp is older than some existing migrations: review pending migrations
   rather than blindly pushing every pending file. It depends on existing
   `profiles`, `friendly_games`, `venues`, `notifications`, `is_account_blocked`,
   `push_allowed`, Supabase Vault and `pg_net`.
2. In that project's Edge Function secrets, set:
   - `FCM_SERVICE_ACCOUNT_JSON`: the full server-only service-account JSON.
   - `MOBILE_PUSH_WEBHOOK_SECRET`: a new random secret, at least 32 bytes.
3. The function is already deployed on production. For updates, deploy only this
   function, explicitly choosing the production project:

   ```sh
   supabase functions deploy notify-mobile --project-ref <PRODUCTION_REF> --no-verify-jwt
   ```

   JWT verification is off because this function validates its dedicated webhook
   secret before reading any notification or sending any message. Public anon or
   publishable keys cannot authorize this endpoint.
4. In Supabase Vault, create:
   - `mobile_push_function_url`:
     `https://<PRODUCTION_REF>.supabase.co/functions/v1/notify-mobile`.
   - `mobile_push_webhook_secret`: the same value as `MOBILE_PUSH_WEBHOOK_SECRET`.
5. Publish the website changes, build a Firebase-configured mobile release and
   install/distribute it. Existing app binaries cannot receive native FCM pushes.
   Open the updated app, sign in, enable phone notifications, and follow a sport.

The existing Web Push forwarding function remains independent. Missing mobile
configuration skips native dispatch without blocking notification creation.
Delivery uses the existing `pg_net` best-effort style; there is no automatic retry
queue for transient FCM/network failures. Inspect `net._http_response` and function
logs when diagnosing a failed send. FCM/APNs delivery also depends on system
notification permissions and OS delivery policies; Android force-stop requires
the user to reopen the app.

## Validation

Passed: SQL integration tests in PGlite, TypeScript, ESLint on changed components,
Deno type-checking, Flutter tests and an Android debug build. Flutter analysis has
one pre-existing informational warning about `Permission.calendar`. iOS signing,
building and real-device delivery remain unverified.

Run from the website repository:

```sh
node scripts/check-mobile-game-push.mjs
npm run typecheck
npx deno check --config supabase/functions/notify-mobile/deno.json supabase/functions/notify-mobile/index.ts
```

Run from the Flutter project:

```sh
flutter test
flutter analyze --no-fatal-infos
flutter build apk --debug
```

Before calling delivery verified, test on real Android and iOS devices:

1. Use two different accounts. The recipient enables notifications and follows
   the game's sport; the organizer creates a public game and completes approval.
2. Verify title, sport, date, time, venue and navigation while the recipient app
   is foregrounded, backgrounded and terminated normally.
3. Confirm a private/unapproved game does not announce, and a blocked organizer,
   unfollowed sport, disabled push and quiet hours retain their existing behavior.
4. Toggle phone notifications off, sign out and change accounts on the same
   device; verify no notifications reach the former account's registration.
5. Refresh/reinstall the app and confirm a new token is bound, and an expired
   registration is cleaned without deleting healthy registrations.

References: [Flutter FCM setup](https://firebase.google.com/docs/cloud-messaging/flutter/get-started),
[background message behavior](https://firebase.google.com/docs/cloud-messaging/flutter/receive-messages),
[HTTP v1 sending](https://firebase.google.com/docs/cloud-messaging/send/v1-api).

## Last four places alert

Applied on production December 4, 2026:
`supabase/migrations/20261204212752_last_four_game_places_alert.sql`.

- `playza-last-four-game-alerts` runs every minute, scanning future public,
  payment-approved open/full games with exactly four remaining places. All
  non-waitlisted roster entries count, including guests and payment holds, matching
  existing game capacity enforcement. A game that moves past four between scans
  does not produce a stale four-places claim.
- All active accounts with game alerts enabled receive (sport follows are not required)
  `فاضل ٤ أماكن بس! 🔥` and a body naming the game, Cairo date/time and
  `الحق احجز مكانك!`. The link opens that specific game.
- Organizers, current participants and accounts with blocks in either direction
  are excluded. Existing notification preferences, push permission and quiet-hour
  behavior apply through the existing notification triggers.
- A server-only RLS ledger deduplicates per game/account, including when the count
  leaves and returns to four. New accounts can receive their first alert while
  four places remain. Batches are limited to 1,000 recipients per game per run.
- Uses the existing browser/native dispatch; no further app build is needed beyond
  Firebase-configured Android release 1.0.3+4. Physical delivery remains unverified:
  no registered devices were present at the production verification check.
- Integration regression: `node scripts/check-last-four-game-alerts.mjs`.
  Production function ran successfully; the schedule is active and untrusted
  roles cannot invoke the function or access its ledger. No eligible notifications
  were created during that first manual run.

Audience expanded on December 4, 2026 by
`supabase/migrations/20261204213026_last_four_alerts_all_users.sql`: sport-interest
filter removed; notification opt-outs, blocks and participant exclusions remain.
Existing per-account delivery records are retained to prevent duplicates.
