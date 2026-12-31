# Migrated Google authentication preview

Production remains on Supabase; none of these flags enable Production runtime.

- Preview: `/auth-preview`
- Google start: `/api/cloudflare/migrated-google`
- Stable Google callback to register on the existing Playza web OAuth client:
  `https://playza-git-migration-cloudflare-complete-data-9apps.vercel.app/api/cloudflare/migrated-google/callback`
- Existing Google Client ID is set on the migration branch Preview environment.
- Remaining secret: set `PLAYZA_RUNTIME_GOOGLE_CLIENT_SECRET` to the existing Google OAuth client secret, with target **Preview**, branch **migration/cloudflare-complete-data**. Do not rotate it or expose it in Git/chat. Redeploy Preview after setting it.
- Existing Google identities preserve the original user ID. An operator-approved recovery is scoped to the requested migrated account only. It requires a Google SDK verified signature, audience, issuer, nonce, verified Gmail ownership matching the current verified account email, and an allowed account. It refuses conflicting existing Google identities. A separate runtime association records the Google subject and link timestamp; original imported identity records are unchanged.
- No Google subject has been linked to the requested account yet. A real successful Google callback is required first.
- Preview auth Worker has no booking/payment/upload routes.

Validation: 32 automated tests, TypeScript, targeted lint, Next build. Real Google sign-in remains pending the secret and registered callback. Google Cloud Console was unavailable in the automation browser; Supabase Google settings were accessible and enabled.
