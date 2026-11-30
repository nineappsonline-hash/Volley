# Application integration checkpoint — 30 November 2026

This is unfinished application integration, not a production release.

## Implemented

- A server-controlled application backend context switches normal login, Google login, logout, own-profile hooks, friendly-game reads and own upcoming-game reads to the migrated API.
- Normal server `getSession`, `/auth/continue`, dashboard layout, topbar context and `/api/profile/complete` recognize the Cloudflare session. Google continuation destinations stay inside signed state and are sanitized again on return.
- Edge middleware verifies sessions through the same-origin Node session route. It does not hold or forward the Worker service credential. Its API/auth exclusions prevent recursion; platform admin pages still require a verified admin email.
- Own profile completion uses bound SQL, caller identity from the verified session, a member-only field allowlist and revocation/ban rechecks. It cannot set roles, academy membership, subscriptions or another user's profile. Missing member profiles can be restored.
- D1 profile JSON is converted into the array and boolean types the existing React components expect.
- Game reads include published public games and the caller's own private games/bookings, respect the caller's blocks and expose only their own participant records. Invite codes and other players' payment/participant records are excluded.
- Realtime hooks use scoped query invalidation polling when the migrated application backend is selected.

## Gates and validation

`PLAYZA_APPLICATION_PREVIEW_ENABLED=true` is required in addition to the existing migration flags. The application gate refuses `VERCEL_ENV=production` regardless of flags. The new flag has NOT been enabled on Vercel or Production; ordinary pages still use the old backend until remaining integrations are complete.

A separate `playza-application-validation` Worker runs the new account modules on the existing **synthetic** QA D1 database. The real 200-account snapshot and existing Google auth preview Worker were not changed for these tests.

- 38 automated tests pass, including ownership, role claims, profile dates, revoked sessions, private-game visibility and original runtime/payment/view regressions.
- 11 HTTP checks using built Next.js servers connected to real QA D1 pass: secure cookie, persisted session/profile, CSRF denial, profile completion, existing auth continuation, existing dashboard server rendering, admin denial, scoped game reads, resource allowlist, logout revocation and the Production gate.
- TypeScript, changed-file lint and Next.js build pass. Existing repository image warnings remain.
- QA profile fields were restored and QA sessions revoked after verification. No real profiles or bookings were mutated.

The HTTP dashboard check validates server rendering and guards, not all hydrated client widgets. The remaining Supabase-backed widgets/queries must be migrated before claiming a complete dashboard journey.

## Remaining before activation

Normal app signup/recovery, own profile editing/avatar writes, academy/community/shop/notification widgets, full game details/actions, real payment-provider fulfillment and callbacks, all academy/admin/court operations, push/cron/notification delivery, final delta reconciliation and browser validation. The current query module still contains hundreds of legacy table/RPC calls. Do not promote this branch or enable the application backend on real traffic based on the auth and dashboard server checks alone.

Run synthetic HTTP verification only with a disposable member fixture whose profile role is `member`:

    PLAYZA_VALIDATION_STATE=/absolute/private/fixture-state.json node scripts/verify-playza-application.mjs

The HTTP verifier changes the synthetic member's profile completion fields; checkpoint and restore those fields after running. Never point it at migrated real accounts.

## Account settings and notification integration — subsequent checkpoint

The existing own-profile update, username availability, academy, notifications and mark-read hooks now use the scoped account API when the application preview gate is selected. In-app notification alerts use polling rather than a Supabase Realtime subscription in this mode.

- Profile PATCH accepts only display/contact/preferences/location fields and bundled `char-01` through `char-20` avatar selections. IDs, roles, academy/guardian membership, plans, premium expiry and email are rejected. Uploaded avatar URLs are explicitly refused pending owned R2 upload integration.
- Username ownership is checked inside the same SQLite UPDATE as other profile changes. A conflicting username cannot partially update another field; simultaneous claims grant the handle to at most one account.
- Writes recheck session revocation, account deletion and bans in SQL.
- Notifications are read and marked only for the authenticated recipient. Marking another account's notification ID has no effect. Script/external-origin notification links are suppressed in the account API.
- Academy settings use the academy ID from the caller's profile. Invite/calendar tokens are omitted for ordinary members and inactive managers. Only an active, server-verified manager receives their own academy's tokens.

Validation now totals **46 passing automated tests and 17 HTTP checks**. The additional HTTP probes exercise real QA D1 profile/avatar writes, own username availability, CSRF and privilege-field rejection, two-account notification ownership, and the existing academy hook's endpoint. TypeScript, changed-file lint and the Next.js build pass.

The two notification records created for HTTP verification were removed; all changed synthetic profile fields were restored from a private checkpoint, and both probe sessions were revoked. No real account or production configuration was changed. The application preview flag remains disabled on Vercel, and the real-data auth preview Worker remains unchanged.

For these extra HTTP checks, set `PLAYZA_SETTINGS_FIXTURE` to a private checkpoint JSON containing `notifications.ownNotification` and `notifications.otherNotification`; seed those IDs for two synthetic accounts from the validation fixture, then restore the profile and remove only those seeded records after verification. Never use real customer accounts.

Still pending: complete training/payment history queries and hydrated member widgets, R2 avatar uploads, signup/recovery, full game and payment actions, academy/admin/court operations and production cutover validation. This checkpoint is not authorization to promote the branch or enable the unfinished backend on real traffic.
