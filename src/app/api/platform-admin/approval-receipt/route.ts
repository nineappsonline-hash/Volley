import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const query = z.object({
  kind: z.enum(["share", "rent", "subscription"]),
  id: z.string().uuid(),
});
const headers = { "Cache-Control": "private, no-store" };
const fail = (error: string, status: number) =>
  NextResponse.json({ error }, { status, headers });

// Approvals view: signed URLs must be issued by an authenticated super-admin
// backend, never by the browser's restricted storage credentials. Never
// accept an arbitrary storage bucket or path from the request.
export async function GET(request: Request) {
  const parsed = query.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!parsed.success) return fail("Invalid receipt reference", 400);

  const client = createClient();
  const { data: { user }, error: authError } = await client.auth.getUser();
  if (authError || !user) return fail("Sign in again to view the receipt", 401);
  const { data: permitted, error: permissionError } = await client.rpc("is_super_admin");
  if (permissionError || permitted !== true) return fail("Super Admin access required", 403);

  const { kind, id } = parsed.data;
  const config = kind === "share"
    ? { table: "friendly_game_participants" as const, column: "pay_receipt_url", bucket: "game-fee-receipts" }
    : kind === "rent"
      ? { table: "friendly_game_rent_payments" as const, column: "pay_receipt_url", bucket: "game-fee-receipts" }
      : { table: "plan_subscriptions" as const, column: "receipt_url", bucket: "subscription-receipts" };

  try {
    const admin = createAdminClient();
    const { data: row, error: lookupError } = await admin
      .from(config.table).select("id, " + config.column).eq("id", id).maybeSingle();
    if (lookupError) throw lookupError;
    if (!row) return fail("Payment record not found", 404);
    const original = (row as unknown as Record<string, unknown>)[config.column];
    if (typeof original !== "string" || !original.trim()) return fail("No receipt was uploaded for this payment", 404);

    // Stored receipt values can be relative paths or legacy Supabase Storage
    // URLs. Normalize only trusted storage URL shapes and sign server-side.
    let path = original.trim();
    if (/^https?:\/\//i.test(path)) {
      try {
        const url = new URL(path);
        const marker = `/storage/v1/object/`;
        const i = url.pathname.indexOf(marker);
        if (i < 0) return fail("Receipt is stored outside Supabase Storage", 404);
        const after = decodeURIComponent(url.pathname.slice(i + marker.length))
          .replace(/^(?:public|sign|authenticated)\//, "");
        if (!after.startsWith(config.bucket + "/")) return fail("Receipt belongs to a different storage bucket", 404);
        path = after.slice(config.bucket.length + 1);
      } catch { return fail("Invalid receipt storage location", 404); }
    }
    path = path.replace(/^\/+/, "");
    if (path.startsWith(config.bucket + "/")) path = path.slice(config.bucket.length + 1);
    if (!path || path.includes("..") || path.includes("\\"))
      return fail("Invalid receipt file location", 400);

    const { data: signed, error: signError } = await admin.storage
      .from(config.bucket).createSignedUrl(path, 600);
    if (signError || !signed?.signedUrl) {
      console.warn("[approval receipt] signed URL unavailable", {
        kind, id, bucket: config.bucket, code: signError?.name ?? "not_found",
      });
      return fail("Receipt file could not be found in storage. The payment record is unchanged.", 404);
    }
    return NextResponse.json({ url: signed.signedUrl }, { headers });
  } catch (error) {
    console.error("[approval receipt] lookup error", {
      kind, id, code: error instanceof Error ? error.name : "unknown",
    });
    return fail("Could not load receipt from the server. Please retry.", 503);
  }
}
