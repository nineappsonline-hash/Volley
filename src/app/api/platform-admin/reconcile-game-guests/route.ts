import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const noCache = { "Cache-Control": "private, no-store" };
const schema = z.object({ gameId: z.string().uuid() }).strict();

// Backfill only old independent guests originally added through the super-admin
// add-guest RPC. Do not touch registered members or guests sponsored by players.
export async function POST(request: Request) {
  const auth = createClient();
  const { data: { user }, error: authError } = await auth.auth.getUser();
  if (authError || !user)
    return NextResponse.json({ error: "Sign in required" }, { status: 401, headers: noCache });
  const { data: permitted, error: permissionError } = await auth.rpc("is_super_admin");
  if (permissionError || permitted !== true)
    return NextResponse.json({ error: "Admin access required" }, { status: 403, headers: noCache });

  const input = schema.safeParse(await request.json().catch(() => null));
  if (!input.success)
    return NextResponse.json({ error: "Invalid game ID" }, { status: 400, headers: noCache });

  try {
    const db = createAdminClient();
    const { data: game, error: gameError } = await db.from("friendly_games")
      .select("id,status").eq("id", input.data.gameId).maybeSingle();
    if (gameError) throw gameError;
    if (!game || !["open", "full"].includes(game.status))
      return NextResponse.json({ error: "Game cannot be edited" }, { status: 409, headers: noCache });

    // All conditions rechecked server-side at UPDATE time to avoid changing
    // payments submitted by a player or independent guests who paid cash.
    const { data: updated, error } = await db.from("friendly_game_participants")
      .update({ pay_status: "approved", share_amount: 0 })
      .eq("game_id", game.id)
      .is("member_id", null)
      .is("sponsor_participant_id", null)
      .is("pay_method", null)
      .is("pay_receipt_url", null)
      .eq("pay_status", "unpaid")
      .eq("role", "player")
      .eq("is_waitlisted", false)
      .select("id");
    if (error) throw error;
    return NextResponse.json({ approved: updated?.length ?? 0 }, { headers: noCache });
  } catch (error) {
    console.error("[admin legacy guests] update failed", error instanceof Error ? error.message : error);
    return NextResponse.json({ error: "Could not update old admin guests" }, { status: 503, headers: noCache });
  }
}
