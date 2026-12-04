import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Accept all supported Supabase password-recovery formats:
 *   - PKCE ?code= (auto-exchanged on initialize, or exchange explicitly)
 *   - direct email template ?token_hash=...&type=recovery
 *   - implicit hash #access_token=...&refresh_token=...&type=recovery
 *   - verified /auth/confirm route ?recovery=1 (SSR auth cookie)
 *
 * Do not accept an unrelated existing login session as proof of a reset link.
 */
export async function establishPasswordRecovery(auth: SupabaseClient["auth"], href: string) {
  const url = new URL(href);
  const hash = new URLSearchParams(url.hash.slice(1));
  if (url.searchParams.has("error") || hash.has("error") ||
      url.searchParams.has("error_code") || hash.has("error_code")) {
    throw new Error("invalid-recovery-link");
  }
  const tokenHash = url.searchParams.get("token_hash") || hash.get("token_hash");
  const code = url.searchParams.get("code");
  const accessToken = hash.get("access_token");
  const refreshToken = hash.get("refresh_token");
  const type = url.searchParams.get("type") || hash.get("type");
  const verifiedByServer = url.searchParams.get("recovery") === "1";

  if (!tokenHash && !code && !accessToken && !refreshToken && !verifiedByServer) {
    throw new Error("missing-recovery-link");
  }

  // Calling initialize() first lets @supabase/ssr process a PKCE callback when
  // a verifier cookie is available. PKCE codes must not be exchanged twice.
  const init = await auth.initialize();

  if (tokenHash) {
    if (type !== "recovery" && type !== "invite") throw new Error("invalid-recovery-type");
    const { error } = await auth.verifyOtp({ token_hash: tokenHash, type });
    if (error) throw error;
  } else if (accessToken || refreshToken) {
    if (!accessToken || !refreshToken || (type !== "recovery" && type !== "invite")) {
      throw new Error("invalid-recovery-session");
    }
    const { error } = await auth.setSession({
      access_token: accessToken,
      refresh_token: refreshToken,
    });
    if (error) throw error;
  } else if (code) {
    // initialize() normally consumes code automatically. Some browser/SSR
    // combinations do not; attempt one explicit exchange only when needed.
    // Check the session first: the browser client may already have spent the
    // one-time PKCE code when it initialized. Never redeem a consumed code
    // again merely because a separate getUser() request was slow or failed.
    const { data: { session } } = await auth.getSession();
    if (!session) {
      const exchanged = await auth.exchangeCodeForSession(code);
      if (exchanged.error) throw exchanged.error;
    }
  } else if (init.error) {
    throw init.error;
  }

  const { data: { user }, error: userError } = await auth.getUser();
  if (userError) throw userError;
  if (!user) throw new Error("missing-recovery-session");
}
