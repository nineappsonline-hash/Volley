import {applicationPreviewEnabled} from '@/lib/cloudflare/application-mode';
import {migratedAuthFetch,MIGRATED_AUTH_COOKIE} from '@/lib/cloudflare/migrated-auth';
import {courtDraft} from '@/lib/cloudflare/court-draft';
import {RuntimeError,runtimeFailure,requireSameOrigin} from '@/lib/cloudflare/server';
import {NextRequest} from 'next/server';
import { memberDetailsAction } from "@/lib/admin/member-details";
import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { isPlatformAdmin } from "@/lib/platform-admin";

const tables = ["profiles", "academies", "friendly_games", "friendly_game_participants", "friendly_game_rent_payments", "venues", "venue_rentals", "training_sessions", "tournaments", "tournament_participants", "tournament_teams", "tournament_team_members", "tournament_matches", "payments", "attendance", "academy_branches", "membership_plans", "sports", "sport_settings", "academy_training_bookings", "academy_training_programs", "plan_subscriptions"] as const;
// Deterministic pagination order per table; sport_settings has no id column.
const orderColumns: Record<(typeof tables)[number], string> = {
  academy_training_bookings: "id",
  academy_training_programs: "id",
  plan_subscriptions: "id",
  profiles: "id",
  academies: "id",
  friendly_games: "id",
  friendly_game_participants: "id",
  friendly_game_rent_payments: "id",
  venues: "id",
  venue_rentals: "id",
  training_sessions: "id",
  tournaments: "id",
  tournament_participants: "id",
  tournament_teams: "id",
  tournament_team_members: "id",
  tournament_matches: "id",
  payments: "id",
  attendance: "id",
  academy_branches: "id",
  membership_plans: "id",
  sports: "id",
  sport_settings: "sport",
};
export async function GET(request:NextRequest) {
 if(applicationPreviewEnabled()){try{const token=request.cookies.get(MIGRATED_AUTH_COOKIE)?.value;if(!token)throw new RuntimeError(401,'NOT_AUTHENTICATED');const r=await migratedAuthFetch('/account/platform-records',{method:'POST',token,body:{action:'records'}});return NextResponse.json(await r.json(),{status:r.status,headers:{'cache-control':'no-store'}});}catch(e){return runtimeFailure(e);}}

  const { data: { user } } = await createClient().auth.getUser();
  if (!isPlatformAdmin(user)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  try {
    const { data: permitted, error: accessError } = await createClient().rpc("is_super_admin");
    const { error: migrationError } = await createClient().rpc("is_account_blocked");
    if (accessError || migrationError || !permitted) {
      return NextResponse.json({ error: "Apply the platform admin database migration before using this page." }, { status: 503 });
    }
    // Safe runtime diagnostics: never log key bytes, hashes or tokens.
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
    const keyKind = serviceKey.startsWith("sb_secret_") ? "sb_secret"
      : serviceKey.split(".").length === 3 ? "jwt_three_parts"
      : serviceKey.startsWith("{") ? "json"
      : serviceKey.length ? "unexpected_format" : "missing";
    console.info("[platform-admin] key shape", {
      keyKind,
      urlMatchesExpected: process.env.NEXT_PUBLIC_SUPABASE_URL === "https://hunnsvaodzptrvvdnrva.supabase.co",
    });
    const admin = createAdminClient();
    // Missing optional tables (e.g. an unapplied migration) load as empty.
    // Core member records must instead report failures explicitly.
    type AdminRow = Record<string, unknown>;
    const entries = await Promise.all(tables.map(async table => {
      const rows: AdminRow[] = [];
      for (let start = 0; ; start += 1000) {
        const { data, error } = await admin.from(table).select("*").order(orderColumns[table]).range(start, start + 999);
        if (error) {
          // Member-read failures must never masquerade as "no new signups".
          if (table === "profiles") throw error;
          return [table, [] as AdminRow[]] as const;
        }
        rows.push(...data);
        if (data.length < 1000) break;
      }
      return [table, rows] as const;
    }));
    const result = Object.fromEntries(entries);
    const accountEmails = new Map<string, string | null>();
    const bans = new Map<string, string | undefined>();
    for (let page = 1; ; page++) {
      const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
      if (error) throw error;
      data.users.forEach(account => { bans.set(account.id, account.banned_until); accountEmails.set(account.id, account.email ?? null); });
      if (data.users.length < 1000) break;
    }
    result.profiles = result.profiles.map((profile: AdminRow) => ({ ...profile, account_email: accountEmails.get(String(profile.id)) ?? null, banned_until: bans.get(String(profile.id)) ?? null }));
    // A group's open seats are computed by training_program_slots(), not stored
    // on the program row, so the enrollment form needs the catalog to tell how
    // many sessions it can still reserve.
    const { data: catalog } = await admin.rpc("academy_training_catalog");
    if (Array.isArray(catalog)) {
      const slotsByProgram = new Map<string, unknown>(catalog.map((entry: AdminRow) => [String(entry.id), entry.slots ?? []]));
      result.academy_training_programs = result.academy_training_programs.map((program: AdminRow) => ({ ...program, slots: slotsByProgram.get(String(program.id)) ?? [] }));
    } else {
      result.academy_training_programs = result.academy_training_programs.map((program: AdminRow) => ({ ...program, slots: [] }));
    }
    return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    // Log only the structured, non-secret error details. The caller is already
    // verified as a platform admin; never expose service credentials or tokens.
    const failure = error as { code?: string; status?: number; name?: string };
    console.error("[platform-admin] read failed", {
      code: typeof failure?.code === "string" ? failure.code : "unknown",
      status: typeof failure?.status === "number" ? failure.status : null,
      category: typeof failure?.name === "string" ? failure.name : "unknown",
    });
    return NextResponse.json({ error: "Could not load admin records. Check the database migration and server configuration." }, { status: 500 });
  }
}
const optionalText = z.string().trim().nullable().optional();
const optionalNumber = z.preprocess(v => v === "" || v == null ? null : v, z.coerce.number().finite().nonnegative().nullable());
const unavailableSlot = z.object({
  weekday: z.number().int().min(0).max(6),
  start: z.string().regex(/^\d{2}:\d{2}$/, "expected HH:MM"),
  end: z.string().regex(/^\d{2}:\d{2}$/, "expected HH:MM"),
}).refine(slot => slot.start < slot.end, { message: "excluded time must end after it starts" });
const actionSchema = z.discriminatedUnion("action", [
  memberDetailsAction,
  z.object({action:z.literal("member_attendance"),id:z.string().uuid(),attendance_id:z.string().uuid(),is_present:z.boolean()}),
  z.object({ action: z.literal("sport_setting"), sport: z.string().trim().min(1).max(80), min_players: z.number().int().min(2).max(30) }),
  z.object({ action: z.literal("venue"), id: z.string().uuid().optional(),
    academy_id: z.preprocess(v => v === "" || v == null ? null : v, z.string().uuid().nullable().optional()),
    name: z.string().trim().min(1),
    address: optionalText, capacity: z.preprocess(v => v === "" || v == null ? null : v, z.coerce.number().int().nonnegative().nullable()),
    sport_id: z.preprocess(v => v === "" || v == null ? null : v, z.string().uuid().nullable()),
    school_name: optionalText, rental_cost: optionalNumber, rental_hours: z.coerce.number().finite().positive(),
    location_link: optionalText,
    lat: z.preprocess(v => v === "" || v == null ? null : v, z.coerce.number().finite().nullable()),
    lng: z.preprocess(v => v === "" || v == null ? null : v, z.coerce.number().finite().nullable()),
    photos: z.array(z.string().trim().min(1)).nullable().optional(),
    cover_url: optionalText,
    country: optionalText, governorate: optionalText, city: optionalText, contact_person: optionalText, contact_phone: optionalText,
    court_count: z.preprocess(v => v === "" || v == null ? 1 : v, z.coerce.number().int().min(1).max(100)),
    unavailable_slots: z.array(unavailableSlot).default([]),
    working_hours: z.array(unavailableSlot).default([]) }),
  z.object({ action: z.literal("block"), id: z.string().uuid(), blocked: z.boolean() }),
  z.object({ action: z.literal("delete_venue"), id: z.string().uuid(), confirmation: z.string() }),
  z.object({ action: z.literal("delete"), id: z.string().uuid(), confirmation: z.string() }),
]);
export async function POST(request: NextRequest) {
 if(applicationPreviewEnabled()){try{
  requireSameOrigin(request);const token=request.cookies.get(MIGRATED_AUTH_COOKIE)?.value;if(!token)throw new RuntimeError(401,'NOT_AUTHENTICATED');
  const parsed=actionSchema.safeParse(await request.json().catch(()=>null));if(!parsed.success)throw new RuntimeError(400,'INVALID_INPUT');
  const input=parsed.data,requestId=request.headers.get('x-playza-request-id')??crypto.randomUUID();
  const r=await migratedAuthFetch('/account/platform-records',{method:'POST',token,body:{...input,...(input.action==='venue'?{requestId,draftHash:courtDraft(request).hash}:{})}});
  return NextResponse.json(await r.json(),{status:r.status,headers:{'cache-control':'no-store'}});
 }catch(e){return runtimeFailure(e);}}

  const { data: { user } } = await createClient().auth.getUser();
  if (!isPlatformAdmin(user)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const parsed = actionSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues.map(issue => `${issue.path.join(".")}: ${issue.message}`).join("; ") }, { status: 400 });
  const input = parsed.data;
  if (input.action !== "venue" && input.action !== "delete_venue" && input.action !== "sport_setting" && input.id === user!.id) return NextResponse.json({ error: "You cannot modify your own administrator account here." }, { status: 400 });
  try {
    const { data: permitted, error: accessError } = await createClient().rpc("is_super_admin");
    const { error: migrationError } = await createClient().rpc("is_account_blocked");
    if (accessError || migrationError || !permitted) {
      return NextResponse.json({ error: "Apply the platform admin database migration before using this page." }, { status: 503 });
    }
    if (input.action === "delete") {
      const { error } = await createClient().rpc("platform_delete_account", {
        p_id: input.id, p_confirmation: input.confirmation,
      });
      if (error) {
        console.error("[platform-admin] account deletion failed", { code: error.code, message: error.message });
        const missingMigration = error.code === "PGRST202" || error.code === "42883";
        return NextResponse.json({ error: missingMigration
          ? "Apply migration 20261120000000_atomic_account_deletion.sql, then retry deleting the account."
          : error.code === "P0001" ? error.message
          : "Account deletion failed and was rolled back. Check the server log for the database error; no account records were deleted." }, { status: missingMigration ? 503 : 400 });
      }
      return NextResponse.json({ ok: true });
    }
    const admin = createAdminClient();
    if (input.action === "delete_venue") {
      const { data: venue, error: lookupError } = await admin.from("venues").select("id, name").eq("id", input.id).single();
      if (lookupError || !venue) return NextResponse.json({ error: "Playground not found." }, { status: 404 });
      if (input.confirmation !== venue.name) return NextResponse.json({ error: "Enter the playground name exactly to confirm deletion." }, { status: 400 });
      const { error } = await admin.from("venues").delete().eq("id", input.id).select("id").single();
      if (error) return NextResponse.json({ error: "Could not delete playground." }, { status: 400 });
      return NextResponse.json({ ok: true });
    }
    if (input.action === "venue") {
      const { action, id, city, ...changes } = input;
      const { error } = id
        ? await admin.from("venues").update({ ...changes, area: city }).eq("id", id).select("id").single()
        : await admin.from("venues").insert({ ...changes, area: city, academy_id: changes.academy_id ?? null }).select("id").single();
      if (error) return NextResponse.json({ error: error.code === "42703" || error.code === "PGRST204"
        ? "Apply the playground location migration (20260907210000_venue_locations.sql), then retry saving."
        : "Could not save playground. Check that the playground and selected sport still exist." }, { status: 400 });
      return NextResponse.json({ ok: true });
    }
    if (input.action === "sport_setting") {
      // Upsert one platform-wide sport rule (upsert so new sports can be added;
      // the unique key on sport makes this idempotent).
      const { error } = await admin.from("sport_settings").upsert(
        { sport: input.sport, min_players: input.min_players, updated_at: new Date().toISOString() },
        { onConflict: "sport" }
      );
      if (error) return NextResponse.json({ error: error.code === "42P01"
        ? "Apply the sport settings migration (20261019000000_sport_settings.sql), then retry saving."
        : "Could not save the sport setting." }, { status: 400 });
      return NextResponse.json({ ok: true });
    }
    const { data: target, error: lookupError } = await admin.auth.admin.getUserById(input.id);
    const missingAccount = lookupError || !target?.user;
    if (missingAccount) {
      // Family members (children) have no auth.users row — only a profile.
      const { data, error } = await admin.from("profiles")
        .select("name, guardian_id").eq("id", input.id).single();
      if (error || !data || !data.guardian_id) throw new Error("Account not found");
    }
    if (input.action === "member_details") {
      const { action, id, ...changes } = input;
      const { data: profile } = await admin.from("profiles").select("role").eq("id",id).single();
      if (profile?.role !== "member") return NextResponse.json({error:"Choose a member account to edit."},{status:400});
      const {error}=await admin.from("profiles").update(changes).eq("id",id).eq("role","member").select("id").single();
      if(error) throw error;
    } else if (input.action === "member_attendance") {
      const {error}=await admin.from("attendance").update({is_present:input.is_present}).eq("id",input.attendance_id).eq("member_id",input.id).select("id").single();
      if(error)throw error;
    } else if (input.action === "block") {
      if (missingAccount) return NextResponse.json({ error: "Family members have no login account to block." }, { status: 400 });
      const { error } = await admin.auth.admin.updateUserById(input.id, { ban_duration: input.blocked ? "876000h" : "none" });
      if (error) throw error;
    }
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: "Action failed. The account may have related records or the server may be misconfigured. No success was confirmed." }, { status: 400 });
  }
}
