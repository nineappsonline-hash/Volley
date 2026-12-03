import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({
  gameId: z.string().uuid(),
  name: z.string().trim().min(1).max(100),
}).strict();

const headers = { "Cache-Control": "private, no-store" };
const jsonError = (error: string, status: number) =>
  NextResponse.json({ error }, { status, headers });

/**
 * Complimentary guest added explicitly by a super admin.
 *
 * Unlike players' own checkout guests, this is an admin-granted seat:
 * approved immediately with no charge, receipt or review. Only the API
 * (after verifying the logged-in user through Supabase auth + RPC) has
 * service-role access. A DB trigger still enforces roster capacity.
 */
export async function POST(request: Request) {
  const client = createClient();
  const { data: { user }, error: authError } = await client.auth.getUser();
  if (authError || !user) return jsonError("Sign in required", 401);
  const { data: permitted, error: accessError } = await client.rpc("is_super_admin");
  if (accessError || permitted !== true) return jsonError("Super admin access required", 403);

  const input = schema.safeParse(await request.json().catch(() => null));
  if (!input.success) return jsonError("Invalid game ID or guest name", 400);

  try {
    const admin = createAdminClient();
    const { data: game, error: gameError } = await admin
      .from("friendly_games")
      .select("id,status,max_players,creation_payment_approved")
      .eq("id", input.data.gameId)
      .maybeSingle();
    if (gameError) throw gameError;
    if (!game) return jsonError("Game not found", 404);
    if (game.status !== "open" && game.status !== "full")
      return jsonError("Only open or full games may be edited", 409);
    if (!game.creation_payment_approved)
      return jsonError("Organizer booking must be approved first", 409);

    const { count, error: countError } = await admin
      .from("friendly_game_participants")
      .select("id", { count: "exact", head: true })
      .eq("game_id", game.id)
      .eq("is_waitlisted", false);
    if (countError) throw countError;
    if (count != null && count >= game.max_players)
      return jsonError("No places left in this game", 409);

    // No sponsor or member ID => this is an independent admin guest,
    // never charged to an existing user's booking.
    const { data: guest, error: insertError } = await admin
      .from("friendly_game_participants")
      .insert({
        game_id: game.id,
        member_id: null,
        sponsor_participant_id: null,
        player_name: input.data.name,
        role: "player",
        is_waitlisted: false,
        share_amount: 0,
        pay_status: "approved",
        pay_method: null,
        pay_receipt_url: null,
        kickoff_remind_opt_in: false,
      })
      .select("id, pay_status, share_amount")
      .single();
    if (insertError) {
      if (/full|capacity|no player places|no available places/i.test(insertError.message))
        return jsonError("No places left in this game", 409);
      throw insertError;
    }

    // Ensure the game status reflects the newly occupied place.
    if (count != null && count + 1 >= game.max_players) {
      const { error: statusError } = await admin
        .from("friendly_games")
        .update({ status: "full" })
        .eq("id", game.id)
        .in("status", ["open", "full"]);
      if (statusError) console.error("[admin complimentary guest] status refresh failed", { gameId: game.id, message: statusError.message });
    }

    return NextResponse.json({
      id: guest.id,
      payStatus: guest.pay_status,
      amount: guest.share_amount,
    }, { status: 201, headers });
  } catch (error) {
    console.error("[admin complimentary guest] failed", { message: error instanceof Error ? error.message : "unknown" });
    return jsonError("Could not add guest", 503);
  }
}
