"use client";

import { useState } from "react";
import Link from "next/link";
import { CalendarDays, Clock3, MapPin, Copy, Check, Users, ArrowUpRight } from "lucide-react";
import { AnalyticsView } from "@/components/analytics/business-analytics";
import { GameShareActions } from "./game-share-actions";
import { DirectionsLinks } from "@/components/shared/directions-links";
import { AppLogo } from "@/components/shared/app-logo";
import { LanguageToggle } from "@/components/layout/language-toggle";
import { GameParticipantNames, SignedInGameParticipantNames } from "./game-participant-names";
import { PublicGameJoin } from "./public-game-join";
import { useI18n } from "@/lib/i18n";
import { addHoursToTime, formatMoney, formatTime12h, AR_NUMERIC_LOCALE } from "@/lib/constants";
import { gameIsJoinable, publicGamePath } from "@/lib/game-discovery";
import { publicGameShortPath } from "@/lib/game-short-link";
import { SITE_URL } from "@/lib/seo";
import type { SharedGameMeta } from "@/lib/public-games";
import { GameClientCrashObserver } from "./game-client-crash-observer";
import styles from "./shared-game-page.module.css";

type PublicPlayer = { id: string; player_name: string; is_waitlisted: boolean };

export function SharedGamePage({ game, inviteCode, publicParticipants }: { game: SharedGameMeta | null; inviteCode?: string; publicParticipants?: PublicPlayer[] }) {
  const { t, lang, dir } = useI18n();
  const ar = lang === "ar";
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);

  const endTime = game ? addHoursToTime(game.start_time, game.duration_hours) : "";
  const nextDay = Boolean(game && endTime && endTime <= game.start_time.slice(0, 5));
  const price = game ? (game.host_pays ? (ar ? "مجاني" : "Free") : game.share_price == null ? "—" : formatMoney(game.share_price, lang)) : "";
  // The invite-code loader already returns *only approved* participants and
  // deliberately removes pay_status from the public payload. Filtering that
  // sanitized list again by pay_status silently removed everyone (0 players).
  // For public canonical pages the server supplies the same approved roster.
  const roster = game
    ? (inviteCode ? game.participants.filter(p => !p.is_waitlisted) : publicParticipants ?? null)
    : null;
  const confirmed = roster?.length ?? game?.joined ?? 0;
  const spots = game ? Math.max(0, game.max_players - game.joined) : 0;
  // For private games keep the invite code; never expose a private game's id in a public short link.
  const invitePath = game ? (game.is_public ? publicGameShortPath(game.id) : inviteCode ? `/games?join=${encodeURIComponent(inviteCode)}` : publicGamePath(game.id)) : "/";
  const inviteUrl = `${SITE_URL}${invitePath}`;
  const labelDate = game ? new Intl.DateTimeFormat(ar ? AR_NUMERIC_LOCALE : "en-GB", { dateStyle: "medium", timeZone: "Africa/Cairo" }).format(new Date(`${game.game_date}T12:00:00Z`)) : "";
  const sportSlug = game?.sport.toLowerCase().replace(/\s+/g, "-") ?? "volleyball";
  const artSport = ["volleyball", "beach-volleyball", "basketball", "tennis", "padel"].includes(sportSlug) ? sportSlug : "volleyball";

  async function copyInvite() {
    setCopyFailed(false);
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2200);
    } catch {
      setCopyFailed(true);
    }
  }

  return <main className={styles.page} dir={dir}>
    <GameClientCrashObserver />
    {game && <AnalyticsView event="game_view" id={game.id} context={{ sport:game.sport,area:game.area,governorate:game.governorate }} />}
    <header className={styles.header}>
      <Link href="/" aria-label="Playza"><AppLogo className={styles.logo} /></Link>
      <LanguageToggle />
    </header>
    {!game ? <section className={styles.empty}>{t("games_invite_invalid")}</section> : <>
      <article className={styles.card}>
        <div className={styles.hero}>
          <div className={styles.art} style={{ backgroundImage: `url("/images/match-cards/${artSport}.webp")` }} aria-hidden="true" />
          <div className={styles.heroShade} aria-hidden="true" />
          <div className={styles.heroContent}>
            <div className={styles.badge}><span className={styles.statusDot} />{game.status === "open" ? (ar ? "الماتش متاح" : "OPEN GAME") : (game.status === "full" ? (ar ? "العدد مكتمل" : "FULL") : game.status === "completed" ? (ar ? "الماتش انتهى" : "COMPLETED") : game.status === "cancelled" ? (ar ? "الماتش اتلغى" : "CANCELLED") : (ar ? "ماتش ودي" : "FRIENDLY GAME"))} {gameIsJoinable(game) && spots > 0 && <span> · {ar ? `${spots} مكان متاح` : `${spots} SPOTS LEFT`}</span>}</div>
            <div className={styles.sport}>{game.sport} <span aria-hidden="true">/</span> {game.area || game.governorate || game.location || (ar ? "ماتش ودي" : "FRIENDLY GAME")}</div>
            <h1 className={styles.title} dir="auto">{game.title}</h1>
            <p className={styles.tagline}>{ar ? "كوّن فريقك واستمتع بالماتش." : "Good games. Great people. One court to bring everyone together."}</p>
            <div className={styles.chips}><span>{t(`games_gender_${game.gender}`)}</span><span>{ar ? "ماتش ودي" : "Friendly game"}</span></div>
          </div>
        </div>
        <div className={styles.body}>
          <div className={styles.details}>
            <div className={styles.detail}><span className={styles.detailIcon}><CalendarDays size={18}/></span><div><span className={styles.detailLabel}>{ar ? "التاريخ" : "DATE"}</span><strong>{labelDate}</strong></div></div>
            <div className={styles.detail}><span className={styles.detailIcon}><Clock3 size={18}/></span><div><span className={styles.detailLabel}>{ar ? "الوقت" : "TIME"}</span><strong dir="ltr">{formatTime12h(game.start_time, lang)} – {formatTime12h(endTime, lang)}{nextDay && " (+1)"}</strong></div></div>
            <div className={styles.detail}><span className={styles.detailIcon}><MapPin size={18}/></span><div><span className={styles.detailLabel}>{ar ? "المكان" : "LOCATION"}</span><strong dir="auto">{game.map_label}</strong></div></div>
          </div>
          <section className={styles.availability} aria-label={ar ? "السعر والحضور" : "Price and attendance"}>
            <div><p className={styles.price}>{price}{!game.host_pays && game.share_price != null && <small>{ar ? "للفرد" : "/ player"}</small>}</p>
              <p className={styles.playerCount}><Users size={16}/><strong>{confirmed} / {game.max_players}</strong> {ar ? "لاعب مؤكد" : "confirmed players"} <span>· {ar ? `${spots} مكان متاح` : `${spots} spots left`}</span></p>
              <div className={styles.progress} role="progressbar" aria-label={ar ? "نسبة اكتمال الماتش" : "Game occupancy"} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, Math.max(0, Math.round(game.joined / Math.max(1, game.max_players) * 100)))}><span style={{ width: `${Math.min(100, Math.max(0, game.joined / Math.max(1, game.max_players) * 100))}%` }} /></div>
            </div>
          </section>
          <div className={styles.participants}>
            {roster ? <GameParticipantNames participants={roster} defaultOpen premium /> : <SignedInGameParticipantNames gameId={game.id} publicCount={game.joined} defaultOpen premium />}
          </div>
          <div className={styles.actions}>
            {gameIsJoinable(game)
              ? <div className={styles.join}><PublicGameJoin game={game} inviteCode={inviteCode} returnTo={inviteCode ? undefined : publicGamePath(game.id)} /></div>
              : <p role="status" className={styles.closed}>{game.status === "cancelled" ? (ar ? "الماتش اتلغى" : "Cancelled") : (ar ? "الماتش انتهى أو بدأ بالفعل" : "This game has started or ended")}</p>}
            <div className={styles.share}><GameShareActions compact game={{ ...game, invite_code: inviteCode, place: game.map_label }} /></div>
            <DirectionsLinks className={styles.directions} locationLink={game.location_link} lat={game.lat} lng={game.lng} query={game.map_label} />
          </div>
          <section className={styles.invite}>
            <div className={styles.inviteText}><h2>{ar ? "ادعي صحابك وكوّن فريق" : "Bring a friend, make a team"}</h2>
              <span dir="ltr" className={styles.inviteUrl} title={inviteUrl}>{inviteUrl.replace(/^https?:\/\//, "")}</span>
            </div>
            <button className={styles.copyButton} type="button" onClick={() => void copyInvite()}><span>{copied ? <Check size={16}/> : <Copy size={16}/>}</span>{copied ? (ar ? "اتنسخ!" : "Copied!") : (ar ? "انسخ الدعوة" : "Copy invite")}</button>
            {copyFailed && <p role="status" className={styles.copyFallback} dir="ltr">{inviteUrl}</p>}
          </section>
        </div>
      </article>
    </>}
    <Link className={styles.dashboard} href="/dashboard">{t("nav_dashboard")} <ArrowUpRight size={14}/></Link>
  </main>;
}
