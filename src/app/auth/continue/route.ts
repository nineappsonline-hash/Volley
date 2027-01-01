import { NextResponse } from "next/server";
import { getSession } from "@/lib/session";
import { authDestination, authLink } from "@/lib/auth-redirect";

/** Preserve the complete destination, including fragments, through profile completion. */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const next = authDestination(url.searchParams.get("next"));
  const freshRedirect=(target:string)=>{const result=NextResponse.redirect(new URL(target,url.origin));result.headers.set("cache-control","private, no-store");return result;};
  const session = await getSession();
  if (!session) return freshRedirect(authLink("/login", next));
  const p = session.profile;
  if (p.role === "member" && (!p.phone || !p.gender || !p.birth_date)) {
    return freshRedirect(`/complete-profile?next=${encodeURIComponent(next)}`);
  }
  return freshRedirect(next);
}
