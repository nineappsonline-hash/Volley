# Playza native Cloudflare cutover gates — 2026-12-31

**Production is unchanged.** This is an integration candidate, not permission to
switch the live domain. Deployment remains GitHub → Cloudflare Builds.

## Verified isolated work
- Exact current live branch baseline 97c6ae7b8ab98af7c60a6f7b733182329adaebba.
- Current source structural snapshot: 96 base tables, 7 views, 1,008 columns,
  primary/unique keys; 7,894 copied rows across 103 relations, count parity at
  snapshot, 343 accounts/profiles, 355 provider identities, 77 games, 640 participant rows.
- 119 existing password hashes transferred privately (no plaintext or auth tokens).
- 225 private R2 source objects verified byte-for-byte, 22 separately migrated
  public historic assets verified. 115 old storage records unavailable from source.
  All 191 approved current/open-full match receipt rows have verified source bytes.
- Isolated synthetic D1/R2 runtime succeeded for login, receipt upload, manual
  booking/review, cancellation wallet credit, idempotency, wallet-funded next
  booking, and live avatar changes. No live money movement.
- QA web is isolated, has no source credentials or real account data, is excluded
  from search, and must not send test events to production analytics. The first
  QA frontend build succeeded; authenticated HTTP requests required the explicit
  global_fetch_strictly_public flag for Worker-to-Worker workers.dev requests.
  A later client render exposed stale legacy analytics auth initialization; fixed
  in integration, pending rendered regression check.
- Native Google account signup only creates fresh member identity when verified
  subject/email have no collision with existing account; existing accounts preserve UUID.
  Genuine Google OAuth on QA succeeded (sign in, sign out, sign in again): one
  user and verified Google subject, matching the existing source identity. The
  production redirect URI is registered; production secret installation and
  preserved UUID verification remain final release prerequisites.
- Native game chat added: scoped confirmed-member/organizer reads and sends, private
  R2 JPEG/PNG/WebP, block-aware retrieval, idempotent message IDs, organizer pinning.
  Current and legacy structural SQLite fixture tests cover cross-account denial,
  tampering and replay. Existing production snapshot had zero chat messages.
  Deployed isolated Cloudflare D1/R2 API passed text replay, membership denial,
  pin and exact private image bytes. Frontend browser validation still required.
  Final-score auto-posting and unreferenced upload cleanup remain separate checks.
- Community profile updates, own blocked-member list, block/unblock, reports
  and staff resolution are scoped native actions. Both structural fixture schemas
  passed cross-account denial, report replay and blocked visibility tests; actual
  isolated API also passed block/unblock and report replay.
- Academy follows and public follower counts, own training booking history and
  public 30-day Cairo training catalog/availability now use scoped D1 reads.
  Current and legacy fixture tests passed group capacity and venue conflict rules.
  Native trial/monthly reserve, cancel unpaid, private receipt submit/review,
  rating, replay, court capacity and cross-domain receipt/reference guards now
  pass both structural test schemas. Legacy submitted training receipts have a
  separate offline exact-owner reconciliation script; apply before 0014 guards.
  Actual isolated trial, receipt submit and verified staff approval passed,
  and exact web build succeeded. Academy ledger/payment once-only, scoped manager
  program creation/terms lock/pause, finance receipt access, upload and published
  read of private R2 training media pass both structural tests. Full-size media
  and owner workspace/academy creation still require actual QA and parity. Never
  change a real payment status during testing.
- Shop native member/guest checkout, verified image/PDF receipt, reserve/release
  stock, payment reference, staff approval/rejection/fulfillment, private order
  history and product image, product admin publish/soft-delete/stock concurrency
  pass both structural fixtures. Actual isolated API and web guest checkout, cookie/CSRF,
  receipt approval, stock restore and historical image access passed. Source snapshot four shop
  orders all expired without receipts; final delta may introduce live liabilities.
  Card settlements remain disabled and ambiguous card holds are preserved.
- Native venue-owner direct rentals and payout recording: scoped owner/admin,
  court-capacity conflict guards, idempotent rental requests, immutable paid entries,
  due-date and verified manual reference gates. No transfer execution. Synthetic
  structural tests passed; actual isolated API passed scoped rental and payout recording.
  Exact QA web build succeeded; rendered owner panel still requires review. Source snapshot
  has zero direct rentals and owner payout entries.
- Native sport-follow/alert preference route uses own account only and compare-and-set
  update preserving other preferences; fixture tests passed on both schemas. Actual
  native web smoke passed. External dispatch, push registrations and reminders still required.

- Native match visibility, capacity, own reminder preference, organizer score with
  pinned result and in-app recruitment alerts passed both fixture schemas. No external
  dispatch, no mutation of financial entries, no synthetic push to real accounts.
  Actual isolated D1/API visibility, capacity, opt-in, recruitment cooldown and score replay passed. Exact web build passed.
- Password recovery requires confirmed email, revokes all outstanding reset tokens
  after successful change and revokes old sessions. Branded bilingual reset template,
  canonical host and Playza sender allowlist; can retain existing EMAIL_FROM secret.
  Native Cloudflare Email Sending uses the dedicated verified notify.playza.life
  subdomain; no existing mail DNS changed and no new paid subscription. Real
  isolated QA reset email to the explicitly authorized mailbox was accepted and
  logged delivered by the recipient mail server in Cloudflare at 17:26:04 UTC.
  Exactly one attempt was counted; QA reset and transaction delivery are disabled
  again. Production delivery bindings and notification activation remain gated.

- Academy owner settings, training prices, branches and linked venues: scoped reads,
  owner-only changes, validated text/prices/slug, branch create replay, audit log,
  and branch deletion rejects all dependent references. Native R2 cover/logo/gallery
  uploads validate bytes and scope; private previews, public-only display, deletion
  and historical reference preservation. Both structural fixtures and actual isolated D1/R2 branch CRUD, private/public media,
  and scope tests passed. Rendered web admin still requires review.
- Native academy workspace reads both structural schemas, member contact and finance
  data restricted by capability, approved booking attendance and scoped branch
  assignment guarded without altering existing package credits or financial history.
  Native staff delegation, member details and verified adult guardian links, leads and
  in-app renewal reminder (idempotent, 24-hour cooldown and payment preference)
  now pass both structural schemas and actual isolated API. Source notification
  preference filter also preserved for all native inserts. Native finance adjustments, exact academy credit use (no duplicate cash), immutable
  manual refund records with amount/reference guards, training cancellation and verified
  manual renewal collection pass both structural schemas and actual isolated API.
  Member and guardian renewal request/list/plan views use scoped active plan pricing,
  single pending request and replay; both fixture schemas passed.
  Remaining import, rescheduling and other legacy member functions remain blocked
  rather than writing legacy data.

- Native venue-owner registration and separate owner/court reviews, pending pool
  claims (no transfer of court ownership before admin approval), R2 draft photo
  cookie isolation and upload rate limits, public-only approved photos, scoped
  corrections, schedule conflict protection and deletion guard. Both structural
  fixtures passed; actual isolated web and R2 test pending.
- SEO release gate: compare native sitemap public academy and court families with
  pre-cutover and candidate D1 sources; verify canonical substantive pages and
  missing/private results with no legacy client.

## Strict release gates
1. Port or explicitly replace all existing client/server read and mutation paths.
   Current legacy dependencies include owner workflows, academy training, store
   orders, social/community actions, notification/push/cron, external integrations,
   and historical payment settlement. Do not route live traffic to a preview
   with silently missing features. Require role-scoped tests and explicit error
   paths for unsupported historical liabilities.
2. Compare live schema constraints: 199 check constraints, 200 foreign keys,
   96 PKs, 36 unique constraints. The current structural snapshot does not reproduce
   all PostgreSQL defaults, checks, triggers, RLS or function semantics.
   Validate each supported mutation with SQLite-compatible integrity guards and
   explicit authorization. Do not create general purpose arbitrary SQL endpoints.
3. Final source delta: choose a short user-agreed maintenance window and freeze
   writes/cron/receipt uploads independently of routing; produce a consistent
   private snapshot into a fresh D1 instance or controlled staging replacement.
   Preserve all existing IDs and source rows, compare canonical field values
   and per-table counts, reconcile differences/deletions, verify every current
   receipt hash and payer/group claims. Keep original references for old missing
   files; do not fabricate proof or refund automatically.
4. Reconcile auth identity uniqueness, bans, member roles, all active bookings,
   pending/approved payments and organizer/venue liabilities. Run the offline
   imported-receipt reconciliation only on the final private clone, then apply
   runtime migrations and test that mismatches/duplicate receipts fail closed.
   Preserve Google subject and migrate password hashes. Existing sessions must
   safely reauthenticate; do not copy legacy session tokens.
5. Configure the tested Google OAuth client/redirect on the native domain,
   and the verified native Cloudflare sending domain for reset and booking notifications.
   Test with controlled accounts and no real financial transfer.
6. Production readiness: all current core payment and account flows, wallet
   and external refund claim flow, user-visible UI mobile/desktop, multilingual
   pages, admin/owner/member roles; no browser/client requests to Supabase or
   Vercel; exact commit CI plus exact deployed Worker versions. Keep prior Worker
   serving until parity is verified. Avoid production account/receipt mutation in routine QA.
7. Ensure rollback preserves financial ledger, newly created bookings and refunds:
   do not automatically roll back after successful live writes unless new writes
   are safely reconciled. Record source/target versions and reversible routing
   change, verify domain, auth, catalog, bookings and worker error metrics.

- Venue signup and review: isolated web/API/R2 actual checks passed for guest
  draft isolation, owner pending registration, administrator review and
  correction, pool ownership assignment after approval, public photo exact
  bytes, and blocked-date conflict against a synthetic booked court.
- Native sitemap: real-data private snapshot counts match public legacy
  (2 academy, 6 court, 48 game URLs). Isolated candidate sitemap exact D1
  sets: 2 academy, 5 court, 6 game URLs. Public academy/court/historical match
  had substantive HTML and canonical URLs; private match returned 404.
  Missing court initially rendered HTTP 200 with noindex; metadata now throws
  notFound for missing court/academy and native game runtime errors propagate.
  Recheck on this exact candidate build.
- Native roster preview/commit and booking reschedule: role scopes, optimistic
  invariant guards in atomic D1 batches, exact replay hashes, no authentication
  account created for imported contact-only records, no financial change for
  rescheduled booking. Both synthetic schema tests including 500-row import
  passed. Actual isolated web/API retest required.

## 2026-12-31 17:28 UTC checkpoint
- Exact tested application revision `a22ee05485702a21cf2d3a28b35bd14cc6f90e19`: 124 runtime tests passed, TypeScript clean, exact GitHub CI and Cloudflare web build `87bb7a17-a812-4548-aa0a-26130b343b6c` passed.
- QA Google genuine login, logout and same-subject re-login verified. Native reset email delivered to recipient mail server; delivery provider flags restored disabled. No actual account password reset, booking, wallet transfer or production mutation.
- Live production remains on avatar-only baseline. In-app notifications, push registration/opt-out and local cryptographic dispatch simulations are tested; external push credentials and actual delivery remain unverified. Dormant legacy family, subscription, tournament and account-deletion workflows require native parity or explicit phased release scope. The private source extraction is from 11:05 UTC; no current snapshot may be assumed. Final delta, write freeze, liability reconciliation and rollback are mandatory before switching live traffic.

## 2026-12-31 17:59 UTC: phase-one standby and final synchronization plan
- Mohamed explicitly approved phase-one release of the core account, match, booking and wallet functionality at 17:41 UTC, with family, old subscriptions, tournament management and new academy setup deferred. Public tournament discovery and member tournament history now read native D1, with staged notices for deferred operations. No source data is deleted. Account deletion requests are routed to the authenticated admin inbox for manual payment/booking reconciliation; not represented as completed deletion. QA actual HTTP verified idempotent request and unchanged synthetic account. 127 runtime tests, both structural fixtures, TypeScript, GitHub CI and exact QA build passed.
- Tested application revision cf6e4e99219f7f7d2f1780f6b1361f7b73596562. Production standby web build 367a2a6d-7c8b-4dc3-9eb2-c89a0a985655 succeeded, Worker playza-native-prod-web current version 3eed89ad-0fc7-4a71-9d05-5ecb4f5967f1. Standby binding true; verified homepage and auth/register paths HTTP 503; workers.dev and preview URLs then disabled. Native API worker playza-native-prod-api is still a private unbound stub. Shared random runtime key is independently stored as encrypted secrets on both; tested Google client ID and a second valid secret for same OAuth client are stored only in prod web, QA secret unchanged. Web settings PATCH verified preserves ASSETS and all four encrypted secrets. QA API version 7271ae13-9fc1-478c-8bca-35cecbcbf949, 65 modules, email disabled.
- Prepared D1 playza-native-cutover UUID 51c1d4b2-fa8e-4907-8edb-f0303dc86fd9; private R2 playza-native-cutover-private. GitHub run 53012186600 concluded success: read-only coherent source snapshot at 17:54:30 UTC; 103 public relations, 347 auth accounts, 359 identities, 342 storage records; 227 source files and 22 public media verified byte for byte, 115 previously deferred historical unavailable; all 110 D1 tables and 9,057 rows compared canonically with a private local snapshot. Entire runtime migration + imported receipt reconciliation dry-run succeeded on a private SQLite clone. D1 target deliberately pre-runtime and not bound to production. Source remains authoritative and unchanged. No real financial mutation or external transfer. No deleted source rows.
- Legacy Android Firebase exact original app project not visible in authorized zaitandfilter account; 22 old mobile tokens preserved, no web subscriptions. In-app notifications work; external push temporarily unavailable until the original Firebase project is located and credentials configured. 53 historical pending Kashier orders expired without provider transaction IDs; one historical review-required row, preserve all records, do not fabricate settlement.
- Live serving worker playza-staging version bb59d5de-dba9-4913-acc5-8e56a7bd6e51; apex and www remain mapped to it. A full match scheduled 20:00–22:00 Cairo Dec 31. At 17:59 UTC asked user for explicit maintenance window at 22:15 Cairo (10–15 minute estimated, website/booking unavailable during final sync; external Android push deferred). No approval received at time of checkpoint; do NOT begin downtime until confirmed.
- Final copy and rollback scripts commit da4ee016b87a5d9728872a15c9d49a7b3c13f385: scripts/playza-source-cutover-freeze.sql, scripts/playza-source-cutover-unfreeze.sql, scripts/finalize-native-cutover.py and dedicated workflow .github/workflows/playza-native-cutover-final.yml which starts ONLY if a new push to branch playza-native-final-cutover-20261231. Synthetic PGlite validated legacy source freeze rejects all synthetic writes, allows storage tracking timestamp only, rollback restores writes. Existing source postgres can create all needed triggers. Understand that old app could keep writing directly; move both playza.life and www.playza.life to standby HTTP503, then apply atomic legacy guard during the explicitly approved window. Source guard remains after successful migration so cached clients cannot split writes. Final runner checks guard on all source public tables, auth users/identities and storage objects/buckets, target is still unbound and pre-runtime; takes one consistent snapshot, refreshes changed tables, verifies receipt bytes and full critical identities/bookings/financial rows, applies runtime schema and offline receipt maps. Start final workflow by creating named branch from exact final script commit AFTER guard. If any failure before opening traffic, restore both domains to the original worker, remove only the dedicated freeze triggers using unfreeze SQL and verify old source again; no new live writes permitted. Do not auto-roll back after opening native if real bookings/wallet changes occurred. Native production API deploy from exact QA 65 modules using its own inherited secret, D1 cutover and R2 cutover bindings, native match+wallet+Google signup; workers.dev requires service key and no public access. Configure Cloudflare Email Sending for real user initiated password resets (no additional test send), transaction email activation only after cutover timestamp, in-app reminders and cron, external pushes disabled until verified. Set web standby false via tested PATCH bindings preserving ASSETS, four secrets and all existing plain_text values only after both domains on standby and exact final copy success. Disable workers.dev/previews on web. Verify actual apex+www, public catalogs, controlled existing Google identity, no QA/legacy database bindings, and source guard. Keep user informed of actual outcome and any blocker.

## 2026-12-31 18:59 UTC: phase one live
- Owner initially approved 22:15 but explicitly changed to immediate maintenance at 20:50 Cairo. Both custom domains switched to guarded standby; exact source guard installed and verified on 100 tables plus the storage update trigger. Final run 53020377166 at da4ee016b87a5d9728872a15c9d49a7b3c13f385 completed SUCCESS: coherent frozen snapshot 18:53:11 UTC, changed tables 4, all D1 counts and critical identity, booking, receipt and financial rows exactly reconciled. Duplicate queued attempt was safe-gated; runtime already initialized prevents overwrite. 347 existing auth accounts, 643 participant rows, 342 original source storage metadata, 227 verified objects, 115 previously deferred historical absent, 22 verified public media. No actual transfer or synthetic booking on production. 171 matched receipt provenance mappings.
- Production API playza-native-prod-api version 54a45890-73fb-43b1-9234-04435241cf96, exact 65 verified runtime modules, D1 51c1d4b2-fa8e-4907-8edb-f0303dc86fd9 and private R2 playza-native-cutover-private, inherited encrypted service key, native password reset and new transactional email enabled, recipient mail delivered on prior approved QA test, in-app reminder cron */5 enabled, Android push temporarily disabled with old tokens preserved. Direct unauthenticated API returned 404.
- Production web playza-native-prod-web version 09ea83a9-7117-45dd-a503-d805bfa2c33d at 100%; standby false, both playza.life and www.playza.life verified mapped to it. Public app HTTP 200 on homepage, games, tournaments, academies, courts, login, sitemap, robots, /ar/sports/volleyball, /ar/courts and /ar/play/volleyball-new-cairo; www redirects correctly. API D1 catalogs: 2 academies, 6 venues, 2 shop products. 134 sitemap URLs all playza.life; guest wallet/session correctly 401; no real purchase attempted. Original worker playza-staging version bb59d5de-dba9-4913-acc5-8e56a7bd6e51 retained but workers.dev/preview disabled and old Kashier cron removed. Legacy source write guards REMAIN installed; never remove or revert routing without reconciling any new native sessions, bookings and financial entries. Native web has already accepted real traffic.
- Genuine Google production login using the explicitly approved original identity recorded a native session for the preexisting account, account count remained 347. Browser wallet/history read verification still pending at this checkpoint.
- Subsequent production release script now requires PLAYZA_RELEASE_ACTIVE=true, committed in 00306147404bdf5eef985ebf21dfc35cbce912cd; manual-only Cloudflare trigger f1e3603c-0109-46cd-aa6e-e1f35ba58367 updated accordingly, no new deployment triggered. Always verify exact API/QA release before manual web build, keep site workers.dev/preview disabled, use native database/R2 only. Do not publish via legacy cloudflare-playza-staging pipeline. New production writes must be preserved.

## 2026-12-31 19:14 UTC — phase one complete and browser verified
- Maintenance ended approximately 20:56 Cairo. Both domains HTTP 200 (www redirects to apex). Runtime sessions demonstrate real traffic. Final copy duplicate run 53020413617 explicitly aborted before writing with "Runtime already initialized; do not overwrite." Source guard retained and old site unbound/disabled; never restore source without reconciling post-cutover writes.
- Genuine production Google login to the preexisting authorized account verified through real browser; dashboard, My Games, wallet balance/activity display loaded. Original auth identity preserved, no duplicate account or profile completion requested. QA refund, wallet debit and booking were tested only on isolated synthetic data; no live booking, money transfer or refund performed.
- Two production profile regressions (academy name on member pass, evaluations) fixed by revision 4ab174fec40877d5928b35de2e5ecfe197621d8f. Native evaluation reads scoped to the member or authorized academy administrator; mutation validated and atomic, coach scope verified. Local 128 tests + current schema tests + TypeScript, exact GitHub CI 53022043512, QA API/browser HTTP tests and build 3ba9b15c-b0cd-42b0-8097-6773e9a14322 passed. Production API 76385c52-522e-46dd-b595-f2790c212bc3 (66 modules) and web 61aad19d-5f17-42fd-b920-713550fc0787, exact manual active build 42e55975-2dd0-4ec6-9411-03da4805e3c7 success; no second outage. Both custom domains, encrypted secrets, D1/R2, cron, email flags intact; web public previews/workers.dev disabled. Browser retest confirmed academy name displayed, correct empty evaluation state, no errors, wallet opened; read-only on original account.
- Phase-one release is complete. Deferred by owner: creation/management of tournaments, family, old subscriptions, new academy setup, external Android push until original Firebase project located (22 historical tokens retained). Account deletion is a real authenticated manual review request, not instant. Keep old source read-only for audited fallback/reference only. Continue future work from this native branch and manual active Cloudflare release trigger, never the legacy staging branch. No production traffic should point to QA. No automatic rollbacks after live writes.
