"use client";

import { useEffect, useState } from "react";
import { ChevronDown, Users } from "lucide-react";
import { useUpcomingGameParticipants } from "@/lib/queries";
import { createClient } from "@/lib/supabase/client";
import { useCloudflareApplication, applicationRequest } from "@/lib/cloudflare/application-client";
import { useI18n } from "@/lib/i18n";
import { QueryState } from "@/components/shared/query-state";
import { cn } from "@/lib/utils";
import premiumStyles from "./game-participant-names.module.css";
import { SkillRatingBadge } from "./player-skill-ratings";
import { ProfileAvatar } from "@/components/shared/profile-avatar";

type Player = { member_id?: string | null; sponsor_participant_id?: string | null; id: string; player_name: string; is_waitlisted: boolean; is_guest?: boolean; avatar_url?: string | null; avatar_id?: string | null; skill_rating?: {level:number;count:number}|null };

export function GameParticipantNames({ participants, defaultOpen = false, premium = false }: { participants: Player[]; defaultOpen?: boolean; premium?: boolean }) {
  const { lang } = useI18n();
  const ar = lang === "ar";
  const [open, setOpen] = useState(defaultOpen);
  const heading = ar ? "المشاركون" : "Participants";
  const count = participants.length;
  return (
    <section className={premium ? premiumStyles.roster : "rounded-lg border bg-muted/20"}>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className={premium ? premiumStyles.header : "flex w-full items-center justify-between gap-3 px-3 py-2.5 text-start"}
      >
        <span className={premium ? premiumStyles.headerTitle : "flex items-center gap-1.5 text-sm font-semibold"}>
          <Users className={premium ? premiumStyles.headerIcon : "h-4 w-4 text-primary"} />
          {heading}
          <span className={premium ? premiumStyles.count : "text-xs font-normal text-muted-foreground"}>
            ({count})
          </span>
        </span>
        <ChevronDown
          className={cn(
            "h-4 w-4 shrink-0 text-muted-foreground transition-transform",
            open && "rotate-180"
          )}
        />
      </button>
      {open && (
        <div className={premium ? premiumStyles.content : "border-t p-3"}>
          {count === 0 ? (
            <p className="text-xs text-muted-foreground">{ar ? "لسه مفيش مشاركون" : "No participants yet"}</p>
          ) : (
            <ul className={premium ? premiumStyles.playerGrid : cn("flex flex-wrap gap-2",premiumStyles.mobileGrid)}>
              {[...participants].sort((a, b) => a.player_name.localeCompare(b.player_name, lang)).map((player) => (
                <li key={player.id} className={premium ? premiumStyles.player : cn("inline-flex min-w-0 items-center gap-2 rounded-md bg-background px-2 py-1 text-sm",premiumStyles.mobilePlayer)}>
                  <ProfileAvatar name={player.player_name} url={player.avatar_url} avatarId={player.avatar_id} className={premium ? premiumStyles.avatar : "me-1 inline-flex h-6 w-6 align-middle"} />
                  <div className={cn("min-w-0 flex-1",premiumStyles.playerInfo)}><span className={premium ? premiumStyles.playerName : cn("block",premiumStyles.mobileName)} dir="auto" title={player.player_name}>{player.player_name}</span>{player.skill_rating!==undefined&&!(player.is_guest||player.member_id===null||player.sponsor_participant_id)&&<div className={premiumStyles.ratingInline}><SkillRatingBadge rating={player.skill_rating} premium={premium}/></div>}</div>{(player.is_guest || player.member_id === null || player.sponsor_participant_id) && <span className={premium ? premiumStyles.guest : "ms-1 text-xs text-muted-foreground"}>{premium ? (ar ? "ضيف" : "Guest") : `(${ar ? "ضيف" : "Guest"})`}</span>}
                  {player.is_waitlisted && (
                    <span className={premium ? premiumStyles.guest : "ms-1 text-xs text-muted-foreground"}>
                      ({ar ? "قائمة الانتظار" : "Waitlisted"})
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}

/** Public pages fetch names only after checking the visitor's session. */
export function SignedInGameParticipantNames({ gameId, publicCount, defaultOpen = false, premium = false }: { gameId: string; publicCount?: number; defaultOpen?: boolean; premium?: boolean }) {
  const { lang } = useI18n();
  const cloudflare=useCloudflareApplication();
  const [memberId, setMemberId] = useState("");
  useEffect(() => {
    if(cloudflare){let active=true;void applicationRequest<{user:{id:string}}>("/api/cloudflare/migrated-auth").then(({user})=>{if(active)setMemberId(user.id);}).catch(()=>{if(active)setMemberId("");});return ()=>{active=false;};}
    const client = createClient();
    let active = true;
    let authChanged = false;
    const { data: { subscription } } = client.auth.onAuthStateChange((_event, session) => {
      authChanged = true;
      if (active) setMemberId(session?.user.id ?? "");
    });
    void client.auth.getUser().then(({ data }) => {
      if (active && !authChanged) setMemberId(data.user?.id ?? "");
    }).catch(() => {});
    return () => { active = false; subscription.unsubscribe(); };
  }, [cloudflare]);
  const query = useUpcomingGameParticipants(gameId, memberId);
  if (!memberId) return publicCount == null ? null : <p className="flex items-center gap-2 rounded-lg border px-3 py-3 text-sm font-semibold"><Users className="h-4 w-4 text-primary" aria-hidden="true" />{lang === "ar" ? "المشاركين" : "Participants"} ({publicCount})</p>;
  return <QueryState queries={[query]}><GameParticipantNames participants={query.data ?? []} defaultOpen={defaultOpen} premium={premium} /></QueryState>;
}