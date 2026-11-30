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
