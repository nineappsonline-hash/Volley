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
