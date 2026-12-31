import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { requireSession } from "@/lib/session";
import Link from 'next/link';
import { walletPreviewEnabled } from '@/lib/cloudflare/application-mode';
import { ProfileClient } from "@/components/profile/profile-client";

export const metadata: Metadata = { title: "My Profile" };

export default async function ProfilePage() {
  const { profile } = await requireSession();
  return <>{walletPreviewEnabled()&&<Link className="mb-4 inline-flex rounded-xl border border-border bg-card px-4 py-3 font-semibold" href="/dashboard/wallet">Playza Wallet / محفظتي</Link>}<ProfileClient serverProfile={profile} /></>;
}
