"use client";

import { useSearchParams } from "next/navigation";
import { slugToSport } from "@/lib/sport-slugs";
import { useState } from "react";
import { ArenaHome } from "./arena-home";
import { MemberHomeHeader } from "./member-home-header";
import { useFriendlyGames, useProfile } from "@/lib/queries";
import type { Profile } from "@/lib/types";
import { MemberDiscoveryCards } from "./member-discovery-cards";
import { ShopTeaser } from "@/components/shop/shop-catalog";
import { AcademiesHomeBanner } from "./academies-home-banner";
import { VenueOwnerHomeBanner } from "./venue-owner-home-banner";
import { DesktopNextGame } from "./desktop-next-game";
import styles from "./member-home.module.css";

import { MonthlyHallOfFame } from "./monthly-hall-of-fame";
import { PlayzaFooter } from "@/components/shared/playza-footer";

export function MemberDashboard({ profile }: { profile: Profile }) {
  const { data: ownProfile } = useProfile(profile.id);
  const p = ownProfile ?? profile;
  const games = useFriendlyGames();
  const [search, setSearch] = useState("");
  const params = useSearchParams();
  const [selectedSport, setSelectedSport] = useState(() => slugToSport(params.get("sport") ?? "") ?? "all");

  return <div className="playza-member-dashboard mx-auto flex w-full min-w-0 max-w-[1600px] flex-1 flex-col pb-0">
    <ArenaHome games={games.data ?? []} sport={selectedSport} onSport={setSelectedSport} onSearch={setSearch} />
    <MemberHomeHeader hideHero onSearchChange={setSearch} profile={p} selectedSport={selectedSport} onSportChange={setSelectedSport} name={p.name}>
      <div className={styles.desktopContent}><DesktopNextGame memberId={p.id} /><section id="activity" className="min-w-0 scroll-mt-24">
        <MemberDiscoveryCards search={search} memberId={p.id} hasAcademy={!!p.academy_id} preferences={p} profile={p} focusGameId={params.get("focus") ?? undefined} mode="games" interactive sportFilter={selectedSport} />
      </section></div>
    </MemberHomeHeader>
    <MonthlyHallOfFame />
    <AcademiesHomeBanner />
    <VenueOwnerHomeBanner />
    <ShopTeaser />
    <div className="mt-auto pt-10"><PlayzaFooter fullBleed /></div>
  </div>;
}
