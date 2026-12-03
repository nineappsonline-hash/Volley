import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { gameBookingEmail } from "@/lib/game-booking-email";
import { Resend } from "resend";

export const runtime = "nodejs";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Send one booking acknowledgement after a successful join.
 * Only the authenticated booking owner can request it. All details, including
 * guests and approval status, are retrieved from the database, never the body.
 */
export async function POST(request: Request) {
  const auth = createClient();
  const { data: { user } } = await auth.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = await request.json().catch(() => null);
  const gameId: string = typeof body?.gameId === "string" ? body.gameId : "";
  if (!uuid.test(gameId)) return NextResponse.json({ error: "Invalid game ID" }, { status: 400 });

  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) return NextResponse.json({ error: "Email service unavailable" }, { status: 503 });

  try {
    const db = createAdminClient();
    const { data: participant, error: participantError } = await db.from("friendly_game_participants")
      .select("id,game_id,member_id,player_name,joined_at,is_waitlisted,pay_status")
      .eq("game_id", gameId).eq("member_id", user.id).maybeSingle();
    if (participantError || !participant) return NextResponse.json({ error: "Booking not found" }, { status: 404 });

    // Only the immediate successful-join flow may trigger this receipt.
    // This also prevents an authenticated player from repeatedly emailing old bookings.
    const joinedAt = new Date(participant.joined_at).getTime();
    if (!Number.isFinite(joinedAt) || Math.abs(Date.now() - joinedAt) > 10 * 60_000) {
      return NextResponse.json({ error: "Booking email request window has closed" }, { status: 409 });
    }

    const [{ data: profile, error: profileError }, { data: game, error: gameError }, { data: guests, error: guestError }] = await Promise.all([
      db.from("profiles").select("name,email").eq("id", user.id).single(),
      db.from("friendly_games").select("id,title,sport,game_date,start_time,duration_hours,share_price,host_pays,location,area,playground_id").eq("id", gameId).single(),
      db.from("friendly_game_participants").select("player_name").eq("sponsor_participant_id", participant.id).order("player_name"),
    ]);
    if (profileError || !profile?.email || gameError || !game || guestError) {
      return NextResponse.json({ error: "Booking details unavailable" }, { status: 503 });
    }

    const { data: venue } = game.playground_id
      ? await db.from("venues").select("name,address,area,location_link,lat,lng").eq("id", game.playground_id).maybeSingle()
      : { data: null };

    const location = [venue?.name || game.location, venue?.address || venue?.area || game.area].filter(Boolean).join(", ") || "See booking details";
    const mapLink = typeof venue?.location_link === "string" && /^https:\/\//i.test(venue.location_link)
      ? venue.location_link
      : venue?.lat != null && venue?.lng != null
        ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${venue.lat},${venue.lng}`)}`
        : location !== "See booking details"
          ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(location)}`
          : null;

    const status = !participant.is_waitlisted && participant.pay_status === "approved" ? "confirmed" : "pending";
    const email = gameBookingEmail({
      memberName: (profile.name || participant.player_name || "player").trim(),
      gameName: game.title,
      sport: game.sport || "Sports",
      gameDate: game.game_date,
      startTime: game.start_time,
      durationHours: game.duration_hours ?? null,
      location,
      amountPerPlayer: game.host_pays ? 0 : game.share_price,
      guestNames: (guests ?? []).map(g => g.player_name).filter((name): name is string => typeof name === "string"),
      bookingUrl: `https://playza.life/games/${game.id}`,
      directionsUrl: mapLink,
      status,
    });

    const resend = new Resend(apiKey);
    const { error } = await resend.emails.send({
      from: process.env.EMAIL_FROM || "Playza <onboarding@resend.dev>",
      to: profile.email,
      subject: email.subject,
      html: email.html,
      text: email.text,
    }, { idempotencyKey: `playza-booking/${participant.id}/received-v1` });
    if (error) {
      console.error("[booking-email] Resend rejected booking email", error);
      return NextResponse.json({ error: "Could not send booking email" }, { status: 503 });
    }
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("[booking-email] failed", error);
    return NextResponse.json({ error: "Email temporarily unavailable" }, { status: 503 });
  }
}
