# Playza → Cloudflare migration status (2026-11-30)

This is **an isolated D1 staging snapshot**, not a production cutover.

## Source and destination
- Supabase project: Playza (`uhmcrsplprswkfbguguz`) — still powering production.
- Cloudflare account: Nineappsonline.
- D1 database: `playza-migration` (`ef16c8eb-6f36-40d6-8641-bc5a0787b072`), Western Europe.
- D1 tables created: 100 tables, 998 columns. Columns mapped from PostgreSQL to SQLite primitive types. **PostgreSQL constraints, indexes, defaults, row-level policies, triggers, stored procedures and storage buckets have NOT been converted.**
- Source accounts in `auth.users` and Supabase Auth session/token infrastructure have NOT been migrated.

## Snapshot verification (exact counts for reviewed nonempty tables)
29 nonempty public tables reviewed, 4,245 source records vs 4,184 records copied to D1.
Successful snapshots: `profiles` 191, `friendly_games` 54, `friendly_game_participants` 411, `kashier_orders` 58, `academies` 2, `academy_training_booking_sessions` 53, `academy_training_programs` 4, `academy_venues` 3, `venues` 6, `sport_settings` 2, `sports` 34, `membership_plans` 4, `confirmed_payment_emails` 336, `friendly_game_rent_payments` 3, `shop_products` 2, `shop_variants` 60, `app_settings` 1, `notifications` 2922, `beach_game_totals` 1, `playground_ratings` 28, `schedule_templates` 2, `support_categories` 6, `support_routing_prefs` 1.
Blocked by tool safety checks and **NOT copied**: `academy_training_bookings` 8, `game_payment_email_queue` 32, `shop_orders` 4, `academy_audit_log` 2, `academy_member_ledger` 6, `beach_game_sessions` 9. Total 61 missing snapshot rows, plus accounts and storage not included in 4,245.
Source database is live: post-snapshot writes require a fresh differential or consistent final import. **No primary/unique indexes** yet, so do not run naive additive imports against this snapshot.

## Remaining work before Cloudflare is safe for production
1. Export and copy the remaining six tables through an approved secure method, then validate all counts and checksums.
2. Copy private/public Supabase Storage objects to R2 and preserve access controls.
3. Design and implement secure authentication/session management; preserve Google sign-in behavior and user IDs or provide secure account linking. Do not copy passwords as plaintext.
4. Migrate PostgreSQL business logic (triggers/RPC functions), foreign keys, defaults, constraints, uniqueness, indexes and RLS policies into D1 schema plus server-side authorization in Workers.
5. Implement and secure Workers API/route handlers (especially booking capacity, approvals, payment callbacks, idempotency, refunds), and connect the Next.js app to those routes.
6. Test player login, profiles, game joins/waitlists, invitations, academy enrollment, Kashier callbacks, payouts, uploads, admin permissions and history; run concurrent booking tests.
7. Freeze writes briefly or dual-write with an audited queue; run final delta sync and verify all counts and key relationships.
8. Only then switch production traffic; keep Supabase read-only as rollback backup until cutover acceptance.

**Production stays on Supabase until these steps pass.** Never switch `NEXT_PUBLIC_SUPABASE_*` variables just to point at D1: D1 is not a Supabase-compatible REST/Auth interface.

## Work completed after initial snapshot (2026-11-30)
- Created private R2 bucket `playza-migration-private` in WEUR. No objects copied yet.
- Uploaded isolated Cloudflare Worker `playza-migration-staging`; D1 binding `PLAYZA_DB`, R2 binding `PLAYZA_FILES`. Source: `cloudflare/staging-worker.mjs`. Its only endpoints are GET/HEAD `/health` and `/v1/sports`. There are no customer records, payments, or write routes exposed.
- Enabled separate workers.dev hostname `playza-migration-staging.nineapps-playza.workers.dev`, **not** playza.life. Bindings and deploy verified via Cloudflare management API. Live HTTP smoke test could not be completed in the tooling environment due to DNS/access limitation.
- Created 93 unique indexes reflecting the 93 public tables with PostgreSQL primary keys. These are **unique indexes**, not complete SQLite primary-key/NOT NULL/foreign-key conversions.
- Added `_playza_migration_progress` metadata table in staging D1 to record audit totals and explicit `staging_incomplete_do_not_cutover` state.
- Source metadata inventory: 200 auth users; 209 auth identity records; 8 Supabase Storage buckets; 115 stored objects. **None of these auth or storage records have been migrated.**
- Business logic inventory: 244 public PostgreSQL functions, 158 trigger definitions, 197 foreign-key definitions, 245 indexes. All require compatibility assessment; D1 table and index counts are not equivalent to functional parity.
- Six sensitive tables remain blocked from bulk transfer: `academy_training_bookings` 8; `game_payment_email_queue` 32; `shop_orders` 4; `academy_audit_log` 2; `academy_member_ledger` 6; `beach_game_sessions` 9. **61 records missing** relative to the checked 29-table source snapshot.
- The source and destination are not synchronized continuously. Do not consider counts current after snapshot time.

## Priorities for finishing
1. Obtain an authorized, complete source export for the six blocked tables and Supabase Storage, then checksum and import without exposing private data.
2. Convert and test essential transactions and security rules, including join capacity, payment webhook idempotency, refunds, owner access, and personal data authorization.
3. Decide and implement user auth cutover for 200 current accounts and 209 identities, preserving Google OAuth and sessions using secure links and validated identity ownership.
4. Build integration tests + concurrency tests against the staging Worker; do not publish sensitive APIs without authorization.
5. Freeze source writes for the final delta import or implement properly audited dual-writes; verify entire dataset before switching traffic.


## Additional integrity checks
- Compared exact primary-ID sets between source PostgreSQL and D1 for `profiles` (191/191), `friendly_games` (54/54), `friendly_game_participants` (411/411), and `kashier_orders` (58/58): **all ID sets match**. This is not a complete row-by-row value checksum.
- The copied `notifications` table has 2,922 rows and 2,922 distinct IDs on D1, matching source record count. A single unpaged D1 API retrieval is not reliable for comparing all IDs; use deterministic paginated checks for full comparison.
- The new R2 bucket is PRIVATE and EMPTY; old storage has 8 buckets and 115 objects.
- Staging Worker bindings were read back from Cloudflare and confirmed. External DNS-based smoke checks remain unverified. See `scripts/verify-cloudflare-staging.mjs` for the smoke-test suite.

## Prepared migration workflows (not executed)
- Missing-table import: `.github/workflows/playza-d1-migrate-missing.yml` using `scripts/migrate-playza-missing-tables.py`. Requires repository secrets `SUPABASE_DATABASE_URL`, `CLOUDFLARE_API_TOKEN` (D1 Edit permission). Manually dispatch with confirmation `MIGRATE_STAGING_ONLY`.
- Private Storage transfer: `.github/workflows/playza-r2-migrate-storage.yml` using `scripts/migrate-playza-storage.py`. Requires `SUPABASE_DATABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`. Manually dispatch with confirmation `MIGRATE_PRIVATE_STORAGE`; `SUPABASE_URL` is fixed to source project. Files are copied to private R2 bucket under `<source-bucket>/<source-path>`, then checked by SHA-256 download-back.
- Supabase Storage inventory at preparation time: `game-fee-receipts` **114 private receipts**; `avatars` **1 public image**; the other six buckets empty.
- These GitHub Actions are NOT launched automatically. Connected GitHub tools cannot create repository Actions secrets, and the local runtime has no outbound DNS connection to directly access PostgreSQL or Cloudflare's HTTP API. The user must configure secrets in the repository securely, without pasting credentials into chats or commits. A previously exposed database password should be rotated after migration, including updates to any existing legitimate consumers.
- Production is still Supabase; credentials are not embedded in any committed files.
