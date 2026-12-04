import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Compatibility route for password-reset email templates.
 * Never spend a one-time token on a GET request: mail scanners often follow
 * email links before the real user opens them. Let the browser update-password
 * page verify the hash when the actual user arrives.
 */
export async function GET(request: Request) {
  const from = new URL(request.url);
  const tokenHash = from.searchParams.get("token_hash");
  const type = from.searchParams.get("type");
  const destination = new URL("/auth/update-password", "https://playza.life");

  if (tokenHash && type === "recovery") {
    destination.searchParams.set("token_hash", tokenHash);
    destination.searchParams.set("type", "recovery");
  } else {
    destination.searchParams.set("error", "invalid_recovery_link");
  }

  const response = NextResponse.redirect(destination, 303);
  response.headers.set("Cache-Control", "private, no-store");
  response.headers.set("Referrer-Policy", "no-referrer");
  return response;
}
