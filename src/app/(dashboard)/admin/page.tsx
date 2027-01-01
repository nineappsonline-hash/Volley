import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { isPlatformAdmin } from "@/lib/platform-admin";
import { applicationPreviewEnabled } from "@/lib/cloudflare/application-mode";
import { requireSession } from "@/lib/session";
import { SuperAdminDashboard } from "@/components/super-admin/super-admin-dashboard";

export const metadata: Metadata = { title: "Super Admin" };

export default async function SuperAdminPage() {
  if(applicationPreviewEnabled()){
    const {user}=await requireSession();
    if(user.role!=="super_admin")redirect("/dashboard");
    // Native phase-two restores the role-scoped admin panels; the legacy
    // database path below remains unreachable on the migrated deployment.
    return <SuperAdminDashboard />;
  }
  const { data: { user } } = await createClient().auth.getUser();
  if (!isPlatformAdmin(user)) redirect("/dashboard");

  return <SuperAdminDashboard />;
}
