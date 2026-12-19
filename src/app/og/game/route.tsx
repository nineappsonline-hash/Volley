import { getGameByInviteCode, getPublicGame } from "@/lib/public-games";
import { gamePlace } from "@/lib/game-discovery";
import { createSocialImage } from "@/lib/social-image";
import { OG_IMAGE, SITE_URL } from "@/lib/seo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Public UUIDs resolve only approved public games; private invitations use their invite code. */
export async function GET(request: Request): Promise<Response> {
  const code = new URL(request.url).searchParams.get("code")?.trim() || "";
  try {
    const isPublicId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(code);
    const publicGame = isPublicId ? await getPublicGame(code) : null;
    const game = isPublicId
      ? publicGame && { ...publicGame, map_label: gamePlace(publicGame), is_public: true }
      : await getGameByInviteCode(code);
    if (game) {
      const image = await createSocialImage(game);
      // Render before returning so errors in the image stream also reach the fallback.
      const bytes = await image.arrayBuffer();
      if (bytes.byteLength && image.ok) return new Response(bytes, { headers: image.headers });
    }
  } catch (error) {
    console.error("[game-og] image generation failed", error instanceof Error ? error.message : "unknown");
  }
  return new Response(null, { status: 302, headers: { Location: new URL(OG_IMAGE, SITE_URL).href, "Cache-Control": "no-store" } });
}
