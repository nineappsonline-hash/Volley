import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { gameIdFromShortCode } from "@/lib/game-short-link";
import PublicGamePage, { generateMetadata as generatePublicGameMetadata } from "../../games/[id]/page";

export const dynamic = "force-dynamic";
type Props = { params: Promise<{ code: string }> };

async function canonicalParams({ params }: Props) {
  const id = gameIdFromShortCode((await params).code);
  if (!id) notFound();
  return { params: Promise.resolve({ id }) };
}

/** Serve the approved public game directly at its short share URL. A blank
 * redirect cannot itself be unfurled by messaging clients that don't follow
 * redirects consistently. The canonical public page remains /games/[id].
 * The shared renderer validates public/approved status and exposes no
 * unpublished, private or invite-code data. */
export async function generateMetadata(props: Props): Promise<Metadata> {
  const metadata = await generatePublicGameMetadata(await canonicalParams(props));
  return { ...metadata, robots: { index: false, follow: true } };
}

export default async function ShortGamePage(props: Props) {
  return PublicGamePage(await canonicalParams(props));
}
