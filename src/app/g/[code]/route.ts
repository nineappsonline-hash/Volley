import { redirect, notFound } from "next/navigation";
import { gameIdFromShortCode } from "@/lib/game-short-link";
import { getPublicGame } from "@/lib/public-games";

/** Short links resolve only public, approved game IDs. The original canonical
 * route preserves all metadata, registration flows and historic SEO indexing.
 */
export const dynamic = "force-dynamic";
export async function GET(_request: Request, { params }: { params: { code: string } }) {
  const id = gameIdFromShortCode(params.code);
  if (!id) notFound();
  const game = await getPublicGame(id);
  if (!game) notFound();
  redirect(`/games/${encodeURIComponent(id)}`);
}
