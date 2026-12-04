import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Server exchange for password recovery email templates using token_hash.
 * Reset-password emails should link to:
 * {{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=recovery
 *
 * Keep tokens out of the final browser URL and never use user-controlled
 * destinations for password recovery.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const tokenHash = url.searchParams.get("token_hash");
  const type = url.searchParams.get("type");
  const destination = new URL("/auth/update-password", url.origin);
  destination.searchParams.set("recovery", "1");

  if (tokenHash && type === "recovery") {
    const client = createClient();
    const { error } = await client.auth.verifyOtp({
      token_hash: tokenHash,
      type: "recovery",
    });
    if (!error) {
      const response = NextResponse.redirect(destination);
      response.headers.set("cache-control", "private, no-store");
      return response;
    }
    console.warn("[password recovery] verifyOtp failed", { code: error.code ?? "unknown" });
  }
  // Do not include a token or its hash in the error redirect.
  const failure = new URL("/auth/update-password", url.origin);
  failure.searchParams.set("error", "invalid_recovery_link");
  const response = NextResponse.redirect(failure);
  response.headers.set("cache-control", "private, no-store");
  return response;
}
