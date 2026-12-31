import { ACTIVE_SPORTS, isActiveSport } from "@/lib/active-sports";
import { applicationPreviewEnabled } from "@/lib/cloudflare/application-mode";
import { cache } from "react";
import { unstable_noStore as noStore } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { gameIsJoinable } from "@/lib/seo-eligibility";
import { loadParticipantAvatars, publicParticipant, type ParticipantIdentity, type PublicGameParticipant } from "@/lib/games/participant-avatars";

/**
 * Server-only public reads for the SEO landing pages (/games, /tournaments).
 *
 * RLS restricts `friendly_games` reads to authenticated users and `tournaments`
 * reads to academy members, so these server pages use the admin client — the
 * same pattern as the public academy page (/a/[slug]) — with strict scoping to
 * what is genuinely public:
 * - games: is_public, upcoming, not cancelled/completed
 * - tournaments: hosted by a public academy
 *
 * Every function here is best-effort: on any failure (missing service key on
 * preview deploys, DB unreachable, bad env) it returns empty results so the
 * public pages render their "no data" state instead of a 500.
 *
 * Never import this module from a Client Component.
 */

async function nativeGameQuery<T>(body:Record<string,unknown>,fallback:T):Promise<T>{
  try{
    const {migratedAuthFetch}=await import("@/lib/cloudflare/migrated-auth");
    const response=await migratedAuthFetch('/public/games',{method:'POST',body});
    return response.ok?await response.json() as T:fallback;
  }catch{return fallback;}
}

async function strictNativeGameQuery<T>(body:Record<string,unknown>):Promise<T>{
  const {migratedAuthCall}=await import("@/lib/cloudflare/migrated-auth");
  return await migratedAuthCall("/public/games",body) as T;
}

export type PublicGame = {
  duration_hours?: number;
  min_age?: number | null;
  max_age?: number | null;
  host_pays?: boolean;
  host_total?: number | null;
  booking_total?: number | null;
  id: string;
  title: string;
  description: string | null;
  sport: string;
  area: string | null;
  location: string | null;
  game_date: string;
  start_time: string;
  max_players: number;
  min_players: number;
  status: string;
  skill_level: string | null;
  gender: string;
  share_price: number | null;
  creator_name: string;
  playground: { name: string | null; area: string | null; governorate: string | null; location_link?: string | null; cover_url?: string | null; photos?: string[] | null; country?: string | null } | null;
  joined: number;
};

export type PublicGameDetail = PublicGame & {
  duration_hours: number;
  min_age: number | null;
  max_age: number | null;
  playground: (NonNullable<PublicGame["playground"]> & {
    id: string; address: string | null; country: string | null; cover_url: string | null;
  }) | null;
};

/** Public IDs never resolve private games or expose invite codes or player identities. */
export const getPublicGame = cache(async (id: string): Promise<PublicGameDetail | null> => {
  noStore();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return null;
  if(applicationPreviewEnabled())return (await nativeGameQuery<{game:PublicGameDetail|null}>({action:"detail",gameId:id},{game:null})).game;
  const admin = getAdmin();
  if (!admin) return null;
  const { data, error } = await admin.from("friendly_games").select(
    `id, title, description, sport, area, location, game_date, start_time,
     max_players, min_players, status, skill_level, gender, share_price, host_pays, host_total, booking_total,
     creator_name, duration_hours, min_age, max_age,
     playground:venues(id, name, area, governorate, address, country, location_link, cover_url),
     participants:friendly_game_participants(count)`
  ).eq("id", id).eq("is_public", true).eq("creation_payment_approved", true)
    .in("sport", [...ACTIVE_SPORTS])
    // Embedded left-joined seats affect the count, not whether a public game exists.
    .eq("participants.pay_status", "approved")
    .eq("participants.is_waitlisted", false)
    .maybeSingle();
  if (error || !data) return null;
  const { participants, playground, ...game } = data;
  return { ...game, playground: Array.isArray(playground) ? playground[0] ?? null : playground,
    joined: Number((participants as { count: number }[] | null)?.[0]?.count ?? 0),
  } as PublicGameDetail;
});

/**
 * Paginated sitemap IDs include current AND past public games.
 * Historic URLs can earn stable search visibility long after a short game
 * expires, then lead players to newly scheduled games.
 * Cancelled, private, and never-approved games are excluded.
 */
export async function getPublicGameIds(strictNative=false): Promise<string[]> {
  if(applicationPreviewEnabled()){
    const ids:string[]=[];let after="";
    for(;;){
      const data=strictNative?await strictNativeGameQuery<{ids:string[]}>({action:"ids",after}):await nativeGameQuery<{ids:string[]}>({action:"ids",after},{ids:[]});
      ids.push(...data.ids);
      if(data.ids.length<1000)break;
      if(data.ids[data.ids.length-1]<=after)throw new Error("Invalid game sitemap cursor");
      after=data.ids[data.ids.length-1];
    }
    return ids;
  }
  const admin = getAdmin();
  if (!admin) return [];
  const ids: string[] = [];
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await admin.from("friendly_games").select("id")
      .eq("is_public", true)
      .eq("creation_payment_approved", true)
      .in("sport", [...ACTIVE_SPORTS])
      .neq("status", "cancelled")
      .order("id").range(offset, offset + 999);
    if (error) break;
    ids.push(...(data ?? []).map(game => game.id));
    if (!data || data.length < 1000) break;
  }
  return ids;
}

export type PublicTournament = {
  id: string;
  name: string;
  description: string | null;
  prize: string | null;
  start_date: string;
  end_date: string | null;
  start_time: string | null;
  end_time: string | null;
  participant_fee: number | null;
  max_participants: number | null;
  participant_count: number;
  venue: { name: string | null; area: string | null; governorate: string | null } | null;
  status: string;
  sport: string | null;
  academy: { name: string; slug: string | null; area: string | null; governorate: string | null } | null;
};

const todayISO = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

function getAdmin() {
  try {
    return createAdminClient();
  } catch {
    // Service key not configured (e.g. preview deploys). Pages render their
    // empty state; nothing else in the app depends on it at request time.
    return null;
  }
}

/** Upcoming public friendly games, optionally filtered by sport. */
export async function getPublicGames(sport?: string, maxRows = 100): Promise<PublicGame[]> {
  noStore();
  if (sport && !isActiveSport(sport)) return [];
  if(applicationPreviewEnabled())return (await nativeGameQuery<{games:PublicGame[]}>({action:"list",sport,limit:maxRows},{games:[]})).games;
  const admin = getAdmin();
  if (!admin) return [];
  let query = admin
    .from("friendly_games")
    .select(
      `id, title, description, sport, area, location, game_date, start_time,
       max_players, min_players, status, skill_level, gender, share_price, host_pays, host_total, booking_total,
       creator_name, duration_hours, min_age, max_age, playground:venues(name, area, governorate, country, location_link, cover_url, photos),
       participants:friendly_game_participants(count)`
    )
    .eq("is_public", true).eq("creation_payment_approved", true)
    .in("sport", [...ACTIVE_SPORTS])
    .neq("status", "cancelled")
    .neq("status", "completed")
    .gte("game_date", todayISO())
    // Restrict the embedded left-joined roster, never the parent games.
    // Only approved, non-waitlisted seats contribute to the public joined count.
    // PostgREST filters on a non-inner embed preserve games with zero seats.
    .eq("participants.pay_status", "approved")
    .eq("participants.is_waitlisted", false)
    .order("game_date")
    .order("start_time")
    .limit(Math.max(1, Math.min(100, Math.trunc(maxRows))));

  if (sport) query = query.eq("sport", sport);

  try {
    const { data, error } = await query;
    if (error) return [];
    return (data ?? []).map((g: Record<string, unknown>) => {
      const parts = g.participants as { count?: number }[] | null;
      const { participants: _participants, ...publicRow } = g as unknown as PublicGame & { participants?: unknown };
      const row = g as unknown as PublicGame & { playground: PublicGame["playground"] };
      return {
        ...publicRow,
        playground: Array.isArray(g.playground) ? (g.playground[0] ?? null) : row.playground,
        joined: Number(parts?.[0]?.count ?? 0),
      };
    }).filter(game => gameIsJoinable(game));
  } catch {
    return [];
  }
}

/**
 * Historical game cards for evergreen sport/location discovery pages.
 * Only approved public games are included. Returned records contain no player
 * identities or invitation codes. The final Cairo-time check also catches
 * games that started earlier today.
 */
export async function getRecentPublicGames(sport: string, maxResults = 12): Promise<PublicGame[]> {
  noStore();
  if (!isActiveSport(sport)) return [];
  if(applicationPreviewEnabled())return (await nativeGameQuery<{games:PublicGame[]}>({action:"recent",sport,limit:maxResults},{games:[]})).games;
  const admin = getAdmin();
  if (!admin) return [];
  try {
    const { data, error } = await admin.from("friendly_games")
      .select(`id, title, description, sport, area, location, game_date, start_time,
        max_players, min_players, status, skill_level, gender, share_price, host_pays, host_total, booking_total,
        creator_name, duration_hours, min_age, max_age,
        playground:venues(name, area, governorate, country, location_link, cover_url, photos)`)
      .eq("sport", sport)
      .eq("is_public", true)
      .eq("creation_payment_approved", true)
      .neq("status", "cancelled")
      .lte("game_date", todayISO())
      .order("game_date", { ascending: false })
      .order("start_time", { ascending: false })
      .limit(150);
    if (error) return [];
    const now = new Date();
    return (data ?? []).map((g: Record<string, unknown>) => {
      const row = g as unknown as PublicGame;
      return { ...row, playground: Array.isArray(g.playground) ? g.playground[0] ?? null : row.playground, joined: 0 };
    }).filter(game => !gameIsJoinable(game, now)).slice(0, Math.max(1, Math.min(maxResults, 30)));
  } catch {
    return [];
  }
}

/**
 * Server-only lookup of a single game by its shareable invite code.
 * Powers the rich link preview (metadata + OG image) for shared game links.
 */
export type SharedGameMeta = {
  status: string;
  id: string;
  title: string;
  description: string | null;
  sport: string;
  gender: "male" | "female" | "mixed";
  area: string | null;
  location: string | null;
  governorate: string | null;
  game_date: string;
  start_time: string;
  duration_hours: number;
  max_players: number;
  joined: number;
  share_price: number | null;
  host_pays: boolean;
  host_total: number | null;
  is_public: boolean;
  creator_name: string;
  map_label: string;
  location_link?: string | null;
  cover_url: string | null;
  photos: string[] | null;
  lat: number | null;
  lng: number | null;
  participants: PublicGameParticipant[];
};

export async function getGameByInviteCode(code: string): Promise<SharedGameMeta | null> {
  noStore();
  if(applicationPreviewEnabled())return (await nativeGameQuery<{game:SharedGameMeta|null}>({action:"invite",code},{game:null})).game;
  const admin = getAdmin();
  if (!admin || !code) return null;
  try {
    const { data, error } = await admin
      .from("friendly_games")
      .select(
        `id, title, description, sport, gender, area, location, lat, lng, game_date, start_time, duration_hours,
         max_players, status, share_price, host_pays, host_total, booking_total, is_public, creator_name,
         playground:venues(name, area, governorate, location_link, cover_url, photos),
         participants:friendly_game_participants(id, player_name, is_waitlisted,pay_status,member_id)`
      )
      .eq("invite_code", code.trim().toUpperCase())
      .neq("status", "cancelled")
      .limit(1)
      .single();
    if (error || !data) return null;
    const row = data as unknown as {
      participants?: (ParticipantIdentity & { pay_status: string })[] | null;
      playground?: PublicGame["playground"] | NonNullable<PublicGame["playground"]>[];
    };
    const playground = Array.isArray(row.playground) ? row.playground[0] ?? null : row.playground;
    const confirmed = (row.participants ?? []).filter(p => !p.is_waitlisted && p.pay_status === "approved");
    const avatars = await loadParticipantAvatars(admin, confirmed);
    const meta: SharedGameMeta = {
      location_link: playground?.location_link ?? null,
      cover_url: playground?.cover_url ?? null,
      photos: playground?.photos ?? null,
      lat: data.lat,
      lng: data.lng,
      status: data.status,
      id: data.id,
      title: data.title,
      description: data.description,
      sport: data.sport,
      gender: data.gender,
      area: data.area,
      location: data.location,
      governorate: playground?.governorate ?? null,
      game_date: data.game_date,
      start_time: data.start_time,
      duration_hours: data.duration_hours,
      max_players: data.max_players,
      joined: confirmed.length,
      participants: confirmed.map(p => publicParticipant(p, avatars)),
      share_price: data.share_price,
      host_pays: data.host_pays,
      host_total: data.host_total,
      is_public: data.is_public,
      creator_name: data.creator_name,
      map_label:
        [playground?.name, playground?.area ?? data.area, playground?.governorate]
          .filter(Boolean)
          .join(", ") ||
        data.location ||
        data.area ||
        data.title,
    };
    return meta;
  } catch {
    return null;
  }
}

/** Distinct sports that currently have upcoming public games. */
export async function getPublicGameSports(strictNative=false): Promise<string[]> {
  if(applicationPreviewEnabled())return (strictNative?await strictNativeGameQuery<{sports:string[]}>({action:"sports"}):await nativeGameQuery<{sports:string[]}>({action:"sports"},{sports:[]})).sports;
  const admin = getAdmin();
  if (!admin) return [];
  try {
    const { data, error } = await admin
      .from("friendly_games")
      .select("sport")
      .eq("is_public", true).eq("creation_payment_approved", true)
      .in("sport", [...ACTIVE_SPORTS])
      .neq("status", "cancelled")
      .neq("status", "completed")
      .gte("game_date", todayISO())
      .limit(1000);
    if (error) return [];
    return [...new Set((data ?? []).map((r: { sport: string }) => r.sport))].sort();
  } catch {
    return [];
  }
}

/** Tournaments hosted by public academies, optionally filtered by sport name. */
export async function getPublicTournaments(sport?: string): Promise<PublicTournament[]> {
  noStore();
  if (sport && !isActiveSport(sport)) return [];
  if(applicationPreviewEnabled())return (await nativeGameQuery<{tournaments:PublicTournament[]}>({action:"tournaments",sport},{tournaments:[]})).tournaments;
  const admin = getAdmin();
  if (!admin) return [];
  let query = admin
    .from("tournaments")
    .select(
      `id, name, description, prize, start_date, end_date, start_time, end_time,
       participant_fee, max_participants,
       sport:sports(name),
       venue:venues(name, area, governorate),
       participants:tournament_participants(count),
       academy:academies!inner(id, name, slug, area, governorate, is_public)`
    )
    .eq("academy.is_public", true)
    .order("start_date", { ascending: false, nullsFirst: false })
    .limit(100);

  if (sport) query = query.eq("sports.name", sport);

  try {
    const { data, error } = await query;
    if (error) return [];
    return (data ?? []).map((t: Record<string, unknown>) => {
      const row = t as unknown as PublicTournament & {
        sport: { name: string } | null;
        venue: PublicTournament["venue"];
        participants: { count?: number }[] | null;
        academy: PublicTournament["academy"];
      };
      return {
        id: row.id,
        name: row.name,
        description: row.description,
        prize: row.prize,
        start_date: row.start_date,
        end_date: row.end_date,
        start_time: row.start_time,
        end_time: row.end_time,
        participant_fee: row.participant_fee,
        max_participants: row.max_participants,
        participant_count: Number(row.participants?.[0]?.count ?? 0),
        venue: Array.isArray(row.venue) ? (row.venue[0] ?? null) : (row.venue ?? null),
        status: row.status,
        sport: row.sport?.name ?? null,
        academy: row.academy,
      };
    }).filter(t => isActiveSport(t.sport));
  } catch {
    return [];
  }
}

/** Distinct sports that currently have public tournaments. */
export async function getPublicTournamentSports(strictNative=false): Promise<string[]> {
  if(applicationPreviewEnabled())return (strictNative?await strictNativeGameQuery<{sports:string[]}>({action:"tournament-sports"}):await nativeGameQuery<{sports:string[]}>({action:"tournament-sports"},{sports:[]})).sports;
  const admin = getAdmin();
  if (!admin) return [];
  try {
    const { data, error } = await admin
      .from("tournaments")
      .select("sport:sports(name), academies!inner(is_public)")
      .eq("academies.is_public", true)
      .limit(1000);
    if (error) return [];
    const set = new Set<string>();
    for (const row of data ?? []) {
      const r = row as unknown as { sport: { name: string } | null };
      if (isActiveSport(r.sport?.name)) set.add(r.sport!.name);
    }
    return [...set].sort();
  } catch {
    return [];
  }
}

/** Public game roster: confirmed player display names and avatars only; no contact details or account IDs. */
export async function getPublicGameParticipantNames(gameId: string): Promise<PublicGameParticipant[]> {
  noStore();
  if (!/^[0-9a-f-]{36}$/i.test(gameId)) return [];
  if(applicationPreviewEnabled())return (await nativeGameQuery<{participants:PublicGameParticipant[]}>({action:"roster",gameId},{participants:[]})).participants;
  const admin = getAdmin();
  if (!admin) return [];
  const { data: game, error: gameError } = await admin.from("friendly_games")
    .select("id").eq("id", gameId).eq("is_public", true).eq("creation_payment_approved", true).maybeSingle();
  if (gameError || !game) return [];
  const { data, error } = await admin.from("friendly_game_participants")
    .select("id, player_name, is_waitlisted, member_id")
    .eq("game_id", gameId).eq("pay_status", "approved").eq("is_waitlisted", false)
    .order("player_name").limit(100);
  if (error) return [];
  const confirmed = (data ?? []) as ParticipantIdentity[];
  const avatars = await loadParticipantAvatars(admin, confirmed);
  return confirmed.map(p => publicParticipant(p, avatars));
}
