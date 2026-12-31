import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { isPlatformAdmin } from "@/lib/platform-admin";
import { walletPreviewEnabled } from "@/lib/cloudflare/application-mode";
import { requireSession } from "@/lib/session";
import { SuperAdminDashboard } from "@/components/super-admin/super-admin-dashboard";

export const metadata: Metadata = { title: "Super Admin" };

export default async function SuperAdminPage() {
  if(walletPreviewEnabled()){
    const {user}=await requireSession();
    if(user.role!=="super_admin")redirect("/dashboard");
    // The migrated preview admin path must never use the legacy database.
    // Only the specifically gated, verified refund admin panel is enabled.
    redirect("/dashboard/wallet");
  }
  const { data: { user } } = await createClient().auth.getUser();
  if (!isPlatformAdmin(user)) redirect("/dashboard");

  return <SuperAdminDashboard />;
}
