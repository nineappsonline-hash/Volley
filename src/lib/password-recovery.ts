import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Accept the three Supabase password recovery callback formats:
 * PKCE ?code=, custom email ?token_hash=&type=recovery, and
 * legacy implicit #access_token=&refresh_token=&type=recovery.
 *
 * createBrowserClient can exchange PKCE codes during initialization. Check
 * whether that happened before attempting an explicit exchange so a one-time
 * code is never redeemed twice.
 */
export async function establishPasswordRecovery(auth: SupabaseClient["auth"], href: string) {
  const url = new URL(href);
  const hash = new URLSearchParams(url.hash.slice(1));
  const query = url.searchParams;
  const errorCode = query.get("error_code") || hash.get("error_code") ||
    query.get("error") || hash.get("error");
  if (errorCode) throw new Error(`recovery-provider-error:${errorCode}`);

  const code = query.get("code");
  const tokenHash = query.get("token_hash") || hash.get("token_hash");
  const accessToken = hash.get("access_token");
  const refreshToken = hash.get("refresh_token");

  // Initialize the Supabase browser client once. Some SDK versions exchange
  // the PKCE callback code here; others need exchangeCodeForSession below.
  const { error: initializationError } = await auth.initialize();

  if (tokenHash) {
    const type = query.get("type") || hash.get("type");
    if (type !== "recovery" && type !== "invite") {
      throw new Error("invalid-recovery-type");
    }
    const { error } = await auth.verifyOtp({ type, token_hash: tokenHash });
    if (error) throw error;
  } else if (accessToken || refreshToken) {
    if (!accessToken || !refreshToken ||
        !["recovery", "invite"].includes(hash.get("type") ?? "")) {
      throw new Error("invalid-recovery-session");
    }
    const { error } = await auth.setSession({
      access_token: accessToken,
      refresh_token: refreshToken,
    });
    if (error) throw error;
  } else if (code) {
    // Initialization may have already exchanged the one-time code. Only
    // exchange it ourselves if there is still no authenticated session.
    const { data: { session } } = await auth.getSession();
    if (!session) {
      const { error } = await auth.exchangeCodeForSession(code);
      if (error) throw error;
    }
  } else if (initializationError) {
    throw initializationError;
  }

  const { data: { user }, error: userError } = await auth.getUser();
  if (userError) throw userError;
  if (!user) throw new Error("missing-recovery-session");
}
