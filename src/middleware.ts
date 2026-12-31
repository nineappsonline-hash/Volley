import { applicationPreviewEnabled } from "@/lib/cloudflare/application-mode";
import { updateApplicationSession } from "@/lib/cloudflare/application-middleware";
import { NextResponse, type NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/middleware";

export async function middleware(request: NextRequest) {
  if(process.env.PLAYZA_CUTOVER_STANDBY==="true") return new NextResponse("Playza is being prepared | جاري تجهيز بلايزا",{status:503,headers:{"cache-control":"no-store","x-robots-tag":"noindex","retry-after":"60"}});
  if (request.nextUrl.pathname === "/api/game/beach-stats" || request.nextUrl.pathname === "/webhook" || request.nextUrl.pathname === "/api/cron/reconcile-kashier" || request.nextUrl.pathname.startsWith("/beach-challenge/")) return NextResponse.next();
  if(applicationPreviewEnabled())return updateApplicationSession(request);
  return await updateSession(request);
}

export const config = {
  matcher: [
    /*
     * Match all request paths except for the ones starting with:
     * - _next/static (static files)
     * - _next/image (image optimization files)
     * - favicon.ico (favicon file)
     * - api (handled inside route handlers)
     */
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
