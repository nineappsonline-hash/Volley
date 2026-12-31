# Native avatar and roster integration — isolated preview only

This patch uses the existing Cloudflare application preview gate. It does not
enable production traffic or write real user data.

## Native reads/writes

- Own profile avatar POST-equivalent upload (HTTP PUT) is proxied over the
  verified migrated session, bounded to 5 MiB, magic-byte checked for JPEG,
  PNG or WebP, and stored in the existing private `PLAYZA_FILES` R2 bucket.
  The new key is `avatars/<verified owner>/<random UUID>.<extension>`.
  D1 updates the avatar URL only for the live session and only if the previous
  avatar/preset has not changed concurrently. Failed updates clean their new
  R2 object. The account profile PATCH still refuses caller-supplied avatar keys.
- Own avatar reads require an active migrated session, current profile path and
  verified ownership. Raw R2 object names, other buckets and arbitrary URLs
  cannot be requested. Existing copied legacy avatar paths resolve if their
  objects exist; deferred historical objects fall back to the profile preset.
- Public game detail, game listing, recent games, sitemap IDs, sports, valid
  invite links, public tournament listing/sports and public/authorized roster
  reads use explicit D1 projections via the service-key-only worker API.
  Public games require approval/publication. Invite access requires an exact
  valid code and approval. Native roster includes only confirmed non-waitlisted
  players; guests remain name-only fallback. Existing own booking records are
  retained separately in `participants`; `confirmed_roster` contains the
  minimal names, participant IDs, guest flags and current avatar references.
- Uploaded avatar URLs on match rosters are signed opaque participant URLs;
  they contain no profile ID, R2 object key or private invite code. They expire
  after 24 hours and are served only if the booking remains approved and the
  image is still the current profile avatar. D1 joins the live profile for each
  refreshed match roster. Preset changes immediately invalidate old image URLs.
- Browser native profile upload and preset changes invalidate profile and game
  query caches and refresh server-rendered routes. Native roster and game
  queries refresh on navigation/window focus and polling.

## Production integration prerequisites

The account worker serving `migratedAuthFetch` must have the correct D1 and
**private** `PLAYZA_FILES` bucket binding and existing service secret. No new
schema migration is required for this scope. Old files need separately verified
copy availability; never expose a general-purpose R2 object route.

This is not a complete application cutover: profile-adjacent training/history,
family, password and community-directory widgets still include legacy calls;
booking/payment/receipt and admin operations, all other public pages, auth
provider configuration, cron/outbox processing, final source delta and
end-to-end checks remain governed by the migration release gate.

## Scoped public media compatibility

The current authoritative source project is `hunnsvaodzptrvvdnrva`. Snapshot
inspection found 11 venue-photo and 2 academy-media references using the
historical `jqysnlkykznwdonicwsm` public storage origin. The current native source storage inventory does not include these historical public media bytes; their separately verified copy is tracked in the private provenance manifest. Native public catalogs
and game venue projections replace those legacy references with same-origin
media slots **only** if the private `_playza_migration_public_media` table has a verified row for the exact source project, bucket and object name with the namespaced R2 key, byte count and SHA256, and the R2 object exists. The read verifies bytes, MIME and SHA256; inconsistent project metadata is rejected. A same-name
object copied from another source is never substituted. Missing or unverified
files are removed from returned photo arrays and cover/logo fields become null,
preserving normal UI fallback. The media read route rechecks approval/public
academy status, selected slot and exact R2 provenance, and validates image
bytes; no generic bucket/key route or receipt access is exposed. Historical
media must be copied separately with verified source-project provenance in D1.
