"use client";

import { trackBusinessEvent } from "@/lib/analytics/events";
import { rememberGameJoin } from "@/lib/analytics/registrations";
import { useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { JoinGameDialog } from "./join-game-dialog";

// Load this payment entrypoint as part of the page rather than a separate
// runtime-only chunk: mobile browsers can keep stale chunk URLs after a
// Cloudflare deploy, leaving a broken inline payment error on Join.
import { createClient } from "@/lib/supabase/client";
import { authLink } from "@/lib/auth-redirect";
import { useI18n } from "@/lib/i18n";
import { GamePaymentBoundary } from "./game-payment-boundary";
import {useCloudflareApplication,applicationRequest} from "@/lib/cloudflare/application-client";

export function PublicGameJoin({ game, inviteCode, returnTo }: {
  game: { sport?: string; governorate?: string | null; country?: string | null; id: string; title: string; share_price: number | null; host_pays?: boolean; host_total?: number | null; game_date?: string; start_time?: string; location?: string | null; area?: string | null; max_players?: number; participants_count?: number; joined?: number; status?: string };
  inviteCode?: string;
  returnTo?: string;
}) {
  const { t } = useI18n();
  const cloudflare=useCloudflareApplication();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [paymentOpen, setPaymentOpen] = useState(false);
  const [mode, setMode] = useState<"join" | "pay">("join");
  const [busy, setBusy] = useState(false);
  const destination = returnTo ?? (inviteCode ? `/games?join=${encodeURIComponent(inviteCode)}` : `${pathname}${params.size ? `?${params}` : ""}`);
  const full = game.status === "full" || (game.max_players != null && (game.participants_count ?? game.joined ?? 0) >= game.max_players);
  async function join() {
    if (full) return;
    trackBusinessEvent("join_game_click", {sport:game.sport,governorate:game.governorate,area:game.area,country:game.country});
    rememberGameJoin(game.id);
    setBusy(true);
    try {
      type OwnParticipant={member_id:string;pay_status:string;is_waitlisted:boolean};
      let participant:OwnParticipant|null=null;
      if(cloudflare){
        let user:{id:string};
        try{const session=await applicationRequest<{user:{id:string}}>("/api/cloudflare/migrated-auth");user=session.user;}
        catch(error){if((error as {status?:number}).status===401){window.location.assign(authLink("/login",destination));return;}throw error;}
        // Own historical games include the player's own booking even when
        // public discovery is full or the URL uses a private invite.
        const {games}=await applicationRequest<{games:{id:string;participants:OwnParticipant[]}[]}>("/api/cloudflare/account/my-games");
        participant=games.find(g=>g.id===game.id)?.participants.find(p=>p.member_id===user.id)??null;
      }else{
        const client = createClient();
        const { data: { user }, error } = await client.auth.getUser();
        if (!user) { router.push(authLink("/login", destination)); return; }
        if (error) throw error;
        const { data, error: participantError } = await client.from("friendly_game_participants")
          .select("member_id,pay_status,is_waitlisted").eq("game_id", game.id).eq("member_id", user.id).maybeSingle();
        if (participantError) throw participantError;
        participant=data;
      }
      if (participant && (participant.is_waitlisted || !["unpaid", "rejected"].includes(participant.pay_status))) {
        router.push(`/dashboard/my-games?focus=${encodeURIComponent(game.id)}#game-${game.id}`); return;
      }
      setMode(participant ? "pay" : "join");
      setPaymentOpen(true);
    } catch { toast.error(t("common_error")); }
    finally { setBusy(false); }
  }
  return <>
    <Button className="w-full" disabled={busy || full} onClick={() => void join()}>{t(full ? "community_game_full" : "community_join")}</Button>
    {paymentOpen && <GamePaymentBoundary onRecover={() => setPaymentOpen(false)}><JoinGameDialog open={paymentOpen} onOpenChange={setPaymentOpen} game={game} inviteCode={inviteCode} mode={mode} onSuccess={() => {
      // The receipt has already been submitted at this point. Use a full
      // navigation to the booking summary rather than refreshing a mounted
      // modal/RSC tree. A refresh on some mobile browsers left stale React
      // component state and could crash the entire game page.
      window.location.assign(`/dashboard/my-games?focus=${encodeURIComponent(game.id)}#game-${game.id}`);
    }} /></GamePaymentBoundary>}
  </>;
}
