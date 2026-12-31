import type { Metadata } from "next";
import { requireSession } from "@/lib/session";
import Link from "next/link";
import { walletPreviewEnabled } from "@/lib/cloudflare/application-mode";
import { MyGamesClient } from "@/components/games/my-games-client";

export const metadata: Metadata = { title: "My games" };

export default async function MyGamesPage() {
  const { profile } = await requireSession();
  return <>{walletPreviewEnabled()&&<Link className="mb-4 inline-flex rounded-xl border border-border bg-card px-4 py-3 font-semibold" href="/dashboard/wallet">Wallet &amp; cancellations / المحفظة والإلغاءات</Link>}<MyGamesClient profile={profile} /></>;
}
