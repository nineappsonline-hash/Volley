import type { SupabaseClient } from "@supabase/supabase-js";

export type ParticipantAvatar = { avatar_url: string | null; avatar_id: string | null };
export type ParticipantIdentity = {
  id: string;
  player_name: string;
  is_waitlisted: boolean;
  member_id?: string | null;
};
export type PublicGameParticipant = {
  id: string;
  player_name: string;
  is_waitlisted: boolean;
  is_guest?: boolean;
  skill_rating?: {level:number;count:number}|null;
} & ParticipantAvatar;

const emptyAvatar: ParticipantAvatar = { avatar_url: null, avatar_id: null };

export function avatarForParticipant(participant: Pick<ParticipantIdentity, "member_id">, avatars: ReadonlyMap<string, ParticipantAvatar>): ParticipantAvatar {
  return participant.member_id ? avatars.get(participant.member_id) ?? emptyAvatar : emptyAvatar;
}

/** Only the avatar fields and existing roster fields leave the public data layer;
 * member_id is used internally to find the current profile, never serialized. */
export function publicParticipant(participant: ParticipantIdentity, avatars: ReadonlyMap<string, ParticipantAvatar>): PublicGameParticipant {
  return {
    id: participant.id,
    player_name: participant.player_name,
    is_waitlisted: participant.is_waitlisted,
    ...avatarForParticipant(participant, avatars),
  };
}

/**
 * Match rosters use a live profile lookup instead of copying avatar snapshots
 * into each booking. Browser queries respect profile RLS and the existing
 * public-in-community member directory for cross-academy players. The public
 * game/invite server readers use their already-authorized admin client, scoped
 * to the confirmed roster only. An avatar failure must not hide participants.
 */
export async function loadParticipantAvatars(client: SupabaseClient, participants: ReadonlyArray<Pick<ParticipantIdentity, "member_id">>, useCommunityDirectory = false): Promise<Map<string, ParticipantAvatar>> {
  const ids = [...new Set(participants.flatMap(p => p.member_id ? [p.member_id] : []))];
  const avatars = new Map<string, ParticipantAvatar>();

  async function read(table: "profiles" | "community_members", keys: string[]) {
    for (let i = 0; i < keys.length; i += 100) {
      try {
        const { data, error } = await client.from(table).select("id, avatar_url, avatar_id").in("id", keys.slice(i, i + 100));
        if (!error) for (const row of data ?? []) {
          avatars.set(row.id, {
            avatar_url: typeof row.avatar_url === "string" ? row.avatar_url : null,
            avatar_id: typeof row.avatar_id === "string" ? row.avatar_id : null,
          });
        }
      } catch {
        // Names and counts remain available when the avatar directory fails.
      }
    }
  }

  if (useCommunityDirectory) {
    await read("community_members", ids);
    // Own profile or permitted academy profile can still be visible while it
    // is opted out of cross-academy discovery.
    await read("profiles", ids.filter(id => !avatars.has(id)));
  } else {
    await read("profiles", ids);
  }
  return avatars;
}
