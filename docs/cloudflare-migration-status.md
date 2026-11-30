# Playza → Cloudflare migration status (2026-11-30)

**Data snapshot verified; application cutover is NOT ready. Production still uses Supabase.**

## Scope and destinations

- Source: Supabase Playza `uhmcrsplprswkfbguguz`.
- Repository: `nineappsonline-hash/Volley` (the previously used `nineappsonline/volley` URL was wrong).
- D1 staging: `playza-migration`, `ef16c8eb-6f36-40d6-8641-bc5a0787b072`, WEUR.
- Private R2: `playza-migration-private`; no source file bytes copied.
- Staging Worker: `playza-migration-staging.nineapps-playza.workers.dev`.
- The user explicitly deferred all 115 old Storage files: 114 private game-fee receipts (41,498,476 bytes), one avatar (27,846 bytes). Their definitions and full metadata are preserved, but bytes and working replacement URLs are NOT present.
- No production environment variables, routes, authentication settings, password, or active source cron jobs changed. No paid upgrade was made.

## Application data: verified snapshot

All 93 public base tables contain **4,245 records** matching source content, after normalizing SQLite booleans and JSON fields. The previously missing 61 rows in six tables have been copied.

The seven source views total **875 rows**. All 100 source public relations were reread and their 5,120 combined base/view rows matched D1. This is content comparison, not just count comparison.

The source remained live during the per-batch reads. This is not a single repeatable-read snapshot across all batches, and staging does not receive ongoing writes. A controlled final delta sync is still mandatory before cutover.

Other checks:
- 197 source foreign-key relationships checked by explicit joins: zero orphan references.
- D1 `PRAGMA quick_check`: `ok`.
- 93 previously created unique indexes preserve source primary-key uniqueness. Full FK/default/check/trigger conversion is still pending.

## Authentication and platform archives

These archives are private database records, not active Cloudflare authentication:
- `_playza_auth_users`: 200 full source account records, including existing password hashes.
- `_playza_auth_identities`: 209 full identity records, linked to the archived account IDs.
- Exact account/identity contents match source; zero orphan identities and zero profiles without accounts.
- Private audit chunks preserve 4,276 refresh-token records, 363 sessions, 363 MFA authentication-method claims, 23 OAuth flow-state records, and 85 Auth schema migrations. These historical Supabase tokens are NOT activated as D1 sessions.
- 41 application migration-history records, eight source bucket definitions, all 115 full Storage object metadata records, 82 Storage migrations, and eight source cron definitions are archived.
- Source schema inventory: 998 public columns, 372 platform/auth/storage columns, 523 public constraints, 245 indexes, 247 RLS policies, 244 public function definitions, and 90 non-internal trigger definitions.
- Source definitions are stored in `_playza_migration_audit`; storing PostgreSQL code is **not** conversion/execution in SQLite.
- Supabase could not export the deployed `notify-email` / `notify-push` Edge Function sources because deployment metadata is missing. Repository sources exist, but parity with deployed sources has not been proved. The source functions were not redeployed as a workaround.
- OAuth client credentials, SMTP/service secrets and provider dashboard configuration have not been exported. Existing Supabase Auth sessions cannot simply become independent Cloudflare sessions.

No credentials, password hashes, personal records or source archive payloads are committed to Git. Never add a generic database or archive browsing endpoint.

## View conversion

- Four native SQLite views are installed and source-matched: `blocked_members`, `community_members`, `community_leaderboard`, `game_account_participants`. The original snapshots were renamed under `_playza_snapshot_*` for comparison/rollback.
- `sport_leaderboard_scores` calculates live scores. Native SQLite BINARY name ordering differed from the source en-US ICU ordering, so `sport_leaderboard` remains its verified snapshot. `cloudflare/sport-leaderboard.mjs` prepares runtime ranking using en-US collation, with deterministic ID ordering for identical names. This adapter is tested locally but is not wired into an authenticated application API.
- `member_roster` and `member_session_costs` depend on the verified caller's academy. `cloudflare/academy-view-query.mjs` prepares parameterized, tenant-scoped queries; never pass a client-selected user/academy as the authorization scope. Their old empty snapshot tables remain until the authenticated API is connected.
- `cloudflare/snapshot-schema.sql` is a structural baseline for isolated SQLite tests. It deliberately does NOT represent a fully constrained production schema.
- Migration `0001_private_archive.sql` defines private archives; `0002_live_views.sql` is a one-time view migration. Do not run `0002` again on this already migrated staging DB, or import additive snapshots into the native views.

## Validation completed

```sh
node --test tests/cloudflare-views.test.mjs tests/cloudflare-private-archives.test.mjs
node scripts/verify-cloudflare-staging.mjs
```

- Six local runtime/SQL tests pass: live view updates, community visibility, name fallback, tenant isolation/inactive actors, locale-aware ranking, and blocked private routes.
- Nine live staging HTTP checks pass: health/database connection, sports read, blocked writes, profile denial, and denial of account/identity/archive/auth endpoints.
- These tests do NOT validate real password/Google login, bookings, payment-provider callbacks, concurrency, admin writes, new uploads or notifications on Cloudflare.

## Required before production cutover

1. Convert source business logic and constraints to D1 plus server-side authorization: booking capacity/waitlists, invitations, academy operations, payment callbacks/idempotency/refunds and admin permissions.
2. Implement/test independent authentication, secure account/provider linking, password hashing compatibility, sessions, recovery/email and Google OAuth configuration. Archived accounts alone do not make login functional.
3. Wire the Next.js application to the Workers API; it currently uses Supabase clients, RPCs, Auth, Storage and Realtime.
4. Implement R2 uploads/access control for NEW files; old 115 files may stay deferred per user instruction.
5. Validate all affected end-to-end flows and concurrent writes, run final delta sync under a controlled write transition, and only then switch production.

The old-storage quota is no longer the blocker for the agreed data-copy scope. The remaining blocker is functional application/auth/security migration and its tests. Do not label the project fully migrated or switch production based on matching snapshots.

## Isolated runtime validation — 30 November 2026

An additional Worker and database now exercise replacement application behavior using **synthetic accounts only**. The 200-account data snapshot and production are not connected to this runtime.

- Worker: `playza-runtime-validation.nineapps-playza.workers.dev`.
- Database: `playza-runtime-validation`, `6d2082a6-f612-4d47-948f-ca5b1d4f5884` (WEUR).
- R2 uses private `runtime/` keys for new synthetic receipts. The 115 excluded source objects remain untouched.
- Only branch `migration/cloudflare-complete-data` has Preview-scoped `PLAYZA_RUNTIME_ENABLED`, `PLAYZA_RUNTIME_URL` and encrypted `PLAYZA_RUNTIME_SERVICE_KEY` variables on Vercel. No production variables changed.
- All Next.js runtime/preview routes explicitly refuse `VERCEL_ENV=production`, even if the enable flag is accidentally present. Existing Supabase factories and application pages are unchanged.

### Implemented and tested

1. Existing bcrypt password verification runs on the Next.js Node runtime. The Worker never performs expensive JavaScript password hashing on its free CPU budget. Login counters persist in D1 and include independent account and IP limits.
2. Random opaque sessions are stored as SHA-256 digests in D1. Browser tokens use a persistent Secure/HttpOnly/SameSite=Lax host cookie, renewed on session reads. Logout revokes the server record. Bans and password-reset races are checked before session creation. Membership `profiles.is_active` is deliberately not treated as a global account ban.
3. Migrated Google identities resolve by verified provider subject, retain the same account ID, and never merge accounts by email alone. Google's maintained Node SDK handles PKCE, authorization-code exchange and token signature/audience/issuer/expiry checks; the application adds signed expiring state, nonce and verified-email checks. Real provider redirects remain blocked until credentials and the callback allowlist are configured.
4. Public game listing exposes an explicit field projection without private games or invite codes. Joins enforce invitations, publication, age/gender requirements, server prices, owned receipts and the existing trusted-account exception. The source's disabled waitlist behavior is retained.
5. D1 transaction batches and a capacity trigger protect the last seat and all-or-nothing guest groups. Request IDs reject changed payloads and prevent duplicate joins/checkouts. Game/profile snapshots and ban state are rechecked in the insertion to reject stale validation.
6. New image receipts upload to private R2 keys with owner metadata. Reading is limited to the uploader or a verified platform admin. Another account cannot use the receipt, and one receipt cannot pay two runtime bookings.
7. **Share payments in TEST mode only**: server-priced checkout holds, simulated callback settlement, transaction uniqueness, guest payment propagation, and late-capture review after an expired hold. Callback signature verification is performed by the server before calling the internal settlement route. Paid/review outcomes and booking events go to an outbox; notification delivery is not enabled.
8. Internal account/credential/settlement endpoints require a server-only secret, and the browser proxy uses an explicit route allowlist. Raw archive tables and arbitrary SQL are not exposed. Mutations require an exact same-origin Origin header.

### Validation evidence

- `node --test tests/cloudflare-google.test.mjs tests/cloudflare-runtime.test.mjs tests/cloudflare-views.test.mjs tests/cloudflare-private-archives.test.mjs`: **26 passing tests**.
- `scripts/verify-playza-runtime.mjs`: **14 live checks passed** against real Cloudflare D1/R2 with synthetic accounts. Callbacks were simulated; no payment gateway transaction occurred.
- A live internal identity check confirmed that a synthetic migrated Google subject resolves to its original account and an unlinked subject with the same email is rejected. Actual Google token validation was tested locally using signed RSA tokens and Google's SDK, not a real Google account.
- `scripts/verify-playza-next-runtime.mjs`: **10 HTTP checks passed** using built Next.js servers connected to live Cloudflare. They cover bcrypt login, cookie attributes, cookie-backed D1 sessions, private-game exclusion, CSRF, internal-route isolation, missing provider/payment configuration, logout and the production gate.
- Full Next.js build and TypeScript checks pass. Changed TypeScript/TSX files pass lint with zero warnings. Repository-wide strict lint still reports eight existing image warnings; local prerendering also logs missing legacy Supabase service-role configuration on unrelated pages.

Both live verification scripts require an externally held synthetic fixture state via `PLAYZA_VALIDATION_STATE`. Never commit fixture passwords, runtime service keys, real account hashes or archive payloads. The mutating Worker verification needs fresh synthetic games; do not rerun it against production or the migrated real-data snapshot.

### Remaining before the entire application can move

- Configure `PLAYZA_RUNTIME_GOOGLE_CLIENT_ID`, `PLAYZA_RUNTIME_GOOGLE_CLIENT_SECRET`, and the stable Preview callback `<preview-origin>/api/cloudflare/google/callback`; run a real Google sign-in. Existing linked Google accounts are covered by the resolver; first-time provider linking and new-account signup still need migration.
- Configure separate `PLAYZA_RUNTIME_KASHIER_MODE=test`, `PLAYZA_RUNTIME_KASHIER_API_KEY` and `PLAYZA_RUNTIME_KASHIER_MERCHANT_ID`; run a genuine sandbox checkout and signed callback. Runtime routes intentionally never fall back to the existing live gateway keys.
- Implement password recovery, signup/onboarding and profile writes; convert academy/shop/subscription/rent fulfillment, court/admin operations, full server authorization, scheduled jobs, notification delivery and other RPCs.
- Connect the existing React/Next application queries and authentication clients to the replacement API, then test every user/admin journey. The QA preview is an isolated test surface, not the migrated production UI.
- Only after these gates pass: reconcile live source changes, switch the approved backend and keep a controlled rollback path.

The 19 additional helper functions in the `private` and `playza_private` schemas were also archived privately in D1. They contain pricing, court and academy guards; archiving them is not equivalent to converting them.
