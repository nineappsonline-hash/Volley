"use client";

import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { useI18n } from "@/lib/i18n";
import styles from "./sport-gallery.module.css";

const sports = [
  { slug: "volleyball", en: "Volleyball", ar: "الكرة الطائرة", image: "/images/match-cards/volleyball.webp", accent: "#e4e526", enTag: "Find your team.", arTag: "العب مع فريق جديد." },
  { slug: "basketball", en: "Basketball", ar: "كرة السلة", image: "/images/match-cards/basketball.webp", accent: "#f5a454", enTag: "Own the court.", arTag: "الملعب في انتظارك." },
  { slug: "tennis", en: "Tennis", ar: "التنس", image: "/images/match-cards/tennis.webp", accent: "#deea55", enTag: "Make your next move.", arTag: "كل نقطة فرصة جديدة." },
  { slug: "badminton", en: "Badminton", ar: "الريشة الطائرة", image: "/images/sport-gallery/badminton.svg", accent: "#d9f27d", enTag: "Fast feet. Sharp focus.", arTag: "سرعة وتركيز." },
  { slug: "archery", en: "Archery", ar: "الرماية بالقوس", image: "/images/sport-gallery/archery.svg", accent: "#e4e526", enTag: "Find your focus.", arTag: "ركّز على هدفك." },
] as const;
const wrap = (n: number) => (n + sports.length) % sports.length;
const relative = (index: number, active: number) => ((index - active + 7) % 5) - 2;

export function SportGallery() {
  const { lang } = useI18n();
  const ar = lang === "ar";
  const [active, setActive] = useState(0);
  const [opened, setOpened] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLElement | null>(null);
  const pointer = useRef<{ id: number; x: number; y: number } | null>(null);
  const dragged = useRef(false);
  const lastWheel = useRef(0);
  const current = sports[active];
  const title = (sport: typeof current) => ar ? sport.ar : sport.en;
  const href = (sport: typeof current) => `${ar ? "/ar" : ""}/sports/${sport.slug}`;
  function select(index: number) { setActive(wrap(index)); }
  function open(index: number, button?: HTMLElement) {
    select(index);
    trigger.current = button ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    setOpened(true);
  }
  function close() { setOpened(false); }
  useEffect(() => {
    const node = dialog.current;
    if (!node) return;
    if (opened && !node.open) node.showModal();
    else if (!opened && node.open) { node.close(); trigger.current?.focus(); }
  }, [opened]);
  function down(e: ReactPointerEvent<HTMLDivElement>) {
    if (!e.isPrimary || e.button !== 0) return;
    dragged.current = false;
    pointer.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
  }
  function up(e: ReactPointerEvent<HTMLDivElement>) {
    const p = pointer.current;
    pointer.current = null;
    if (!p || p.id !== e.pointerId) return;
    const dx = e.clientX - p.x;
    if (Math.abs(dx) > 42 && Math.abs(dx) > Math.abs(e.clientY - p.y)) {
      dragged.current = true;
      select(active + (dx < 0 ? 1 : -1));
    }
  }
  return <section className={styles.gallery} aria-labelledby="sport-gallery-heading">
    <div className={styles.intro}>
      <p>PLAYZA / {ar ? "الرياضات" : "SPORTS"}</p>
      <h2 id="sport-gallery-heading">{ar ? "اختار رياضتك." : "Choose your sport."}</h2>
    </div>
    <div className={styles.stage} dir="ltr" onPointerDown={down} onPointerUp={up} onPointerCancel={() => { pointer.current = null; }}
      onWheel={e => { const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.shiftKey ? e.deltaY : 0; if (Math.abs(delta) > 8 && Date.now() - lastWheel.current > 420) { lastWheel.current = Date.now(); select(active + (delta > 0 ? 1 : -1)); } }}
      onKeyDown={e => { if (e.key === "ArrowRight" || e.key === "ArrowLeft") { e.preventDefault(); select(active + (e.key === "ArrowRight" ? 1 : -1)); } }}
      aria-label={ar ? "معرض الرياضات ثلاثي الأبعاد" : "3D sports gallery"}>
      <div className={styles.floor} aria-hidden="true" />
      {sports.map((sport, index) => {
        const offset = relative(index, active);
        return <button id={sport.slug} key={sport.slug} type="button"
          className={styles.card} data-offset={offset} data-active={index === active}
          style={{ "--offset": offset, "--abs": Math.abs(offset), "--accent": sport.accent, "--art": `url("${sport.image}")` } as CSSProperties}
          aria-label={`${title(sport)} – ${index === active ? (ar ? "افتح الرياضة" : "Open sport") : (ar ? "اختار الرياضة" : "Select sport")}`}
          aria-current={index === active ? "true" : undefined}
          onClick={e => { if (dragged.current && e.detail !== 0) { dragged.current = false; return; } if (index === active) open(index, e.currentTarget); else select(index); }}>
          <span className={styles.poster}>
            <span className={styles.posterTop}><span>PLAYZA</span><span>0{index + 1} / 05</span></span>
            <span className={styles.posterTitle}>{sport.en}</span>
            <span className={styles.posterBottom}>{ar ? sport.arTag : sport.enTag}<span className={styles.diagonalArrow} aria-hidden="true"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M6 18 18 6M8 6h10v10"/></svg></span></span>
          </span>
        </button>;
      })}
    </div>
    <div className={styles.controls} dir="ltr">
      <button type="button" className={styles.arrow} aria-label={ar ? "الرياضة السابقة" : "Previous sport"} onClick={() => select(active - 1)}>←</button>
      <div className={styles.caption} aria-live="polite" dir={ar ? "rtl" : "ltr"}>
        <h2>{title(current)}</h2>
        <span>{ar ? "اختار الكارت عشان تبدأ" : "Select the card to explore"}</span>
      </div>
      <button type="button" className={styles.arrow} aria-label={ar ? "الرياضة التالية" : "Next sport"} onClick={() => select(active + 1)}>→</button>
    </div>
    <nav className={styles.dots} aria-label={ar ? "اختيار الرياضة" : "Select a sport"} dir="ltr">
      {sports.map((sport, index) => <button key={sport.slug} type="button" aria-label={title(sport)} aria-pressed={active === index} onClick={() => select(index)}><span /></button>)}
    </nav>
    <a className={styles.explore} href={href(current)} onClick={e => { e.preventDefault(); open(active, e.currentTarget); }}>{ar ? "اكتشف الرياضة" : "Explore sport"} <span className={styles.diagonalArrow} aria-hidden="true"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M6 18 18 6M8 6h10v10"/></svg></span></a>
    <noscript><nav>{sports.map(sport => <a key={sport.slug} href={href(sport)}>{title(sport)} </a>)}</nav></noscript>
    <dialog ref={dialog} className={styles.dialog} onCancel={e => { e.preventDefault(); close(); }} onClick={e => { if (e.target === e.currentTarget) close(); }} aria-labelledby="sport-gallery-detail">
      <div className={styles.detail} style={{ "--art": `url("${current.image}")`, "--accent": current.accent } as CSSProperties}>
        <div className={styles.detailTop}><strong>PLAYZA</strong><button type="button" autoFocus onClick={close}>{ar ? "رجوع للرياضات" : "Back to sports"} <span aria-hidden="true">×</span></button></div>
        <div className={styles.detailCopy} dir={ar ? "rtl" : "ltr"}>
          <p>{ar ? current.arTag : current.enTag}</p>
          <h2 id="sport-gallery-detail">{title(current)}</h2>
          <a href={href(current)}>{ar ? "الماتشات والتدريب" : "Discover games & training"} <span className={styles.diagonalArrow} aria-hidden="true"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M6 18 18 6M8 6h10v10"/></svg></span></a>
        </div>
      </div>
    </dialog>
  </section>;
}
