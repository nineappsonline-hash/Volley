import { getGameByInviteCode, getPublicGame } from "@/lib/public-games";
import { gamePlace } from "@/lib/game-discovery";
import { createSocialImage } from "@/lib/social-image";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Public /games/[id] links pass UUIDs; private /games?join= links pass
 * invite codes. Support both, and always provide an image if the dynamic
 * renderer cannot access its assets in the Cloudflare Workers runtime.
 */
export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const code = (url.searchParams.get("code") ?? "").trim();
  const fallbackUrl = new URL("/og-playza-v2.png", url.origin);

  try {
    if (!code) return Response.redirect(fallbackUrl, 307);

    const isId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(code);
    const previewGame = isId
      ? await getPublicGame(code).then(game => game ? { ...game, map_label: gamePlace(game), is_public: true } : null)
      : await getGameByInviteCode(code);
    if (!previewGame) return Response.redirect(fallbackUrl, 307);

    const response = await createSocialImage(previewGame);
    response.headers.set("Cache-Control", "public, max-age=300, s-maxage=300");
    const bytes = await response.arrayBuffer();
    // Do not label a renderer error body or unexpected image as the game PNG.
    const png = new Uint8Array(bytes);
    if (!response.ok || png.length < 24 || ![137,80,78,71,13,10,26,10].every((byte,i)=>png[i]===byte)) return Response.redirect(fallbackUrl, 307);
    const size = new DataView(bytes);
    if (size.getUint32(16) !== 1200 || size.getUint32(20) !== 630) return Response.redirect(fallbackUrl, 307);
    response.headers.set("Content-Type", "image/png");
    response.headers.set("Content-Length", String(bytes.byteLength));
    response.headers.set("X-Content-Type-Options", "nosniff");
    return new Response(bytes, { headers: response.headers });
  } catch (error) {
    // Meta, WhatsApp and other unfurlers must not receive a 500 response:
    // image/font reads in Node aren't always available on Workers.
    console.error("Playza game OG renderer failed", error instanceof Error ? error.message : "unknown");
    return Response.redirect(fallbackUrl, 307);
  }
}
