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
const wrap = (n: number) => ((n % sports.length) + sports.length) % sports.length;
const relative = (index: number, position: number) => ((index - position + 2.5) % 5 + 5) % 5 - 2.5;
const Arrow = () => <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M6 18 18 6M8 6h10v10"/></svg>;

export function SportGallery() {
  const { lang, toggleLang } = useI18n();
  const ar = lang === "ar";
  const [position, setPosition] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [opened, setOpened] = useState(false);
  const [closing, setClosing] = useState(false);
  const active = wrap(Math.round(position));
  const current = sports[active];
  const dialog = useRef<HTMLDialogElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const cards = useRef<(HTMLButtonElement | null)[]>([]);
  const previousOffsets = useRef<number[]>([]);
  const offsets = sports.map((_, i) => relative(i, position));
  const wraps = offsets.map((offset, i) => Math.abs(offset - (previousOffsets.current[i] ?? offset)) > 3);
  useEffect(() => { previousOffsets.current = offsets; });
  const trigger = useRef<HTMLElement | null>(null);
  const pointer = useRef<{ id: number; x: number; y: number; position: number; moved: boolean } | null>(null);
  const suppressClick = useRef(false);
  const wheelAt = useRef(0);
  const positionRef = useRef(position);
  const motionTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  positionRef.current = position;
  const title = (sport: typeof current) => ar ? sport.ar : sport.en;
  const href = (sport: typeof current) => `${ar ? "/ar" : ""}/sports/${sport.slug}`;
  function move(by: number) { setPosition(n => Math.round(n) + by); }
  function select(index: number) { setPosition(n => Math.round(n + relative(index, n))); }
  function setOrigin(index: number) {
    const rect = cards.current[index]?.getBoundingClientRect();
    if (!rect || !dialog.current) return;
    const s = dialog.current.style;
    s.setProperty("--from-x", `${rect.left}px`);
    s.setProperty("--from-y", `${rect.top}px`);
    s.setProperty("--from-scale-x", String(rect.width / window.innerWidth));
    s.setProperty("--from-scale-y", String(rect.height / window.innerHeight));
  }
  function open(index: number, button?: HTMLElement) {
    if (opened || closing) return;
    select(index);
    setOrigin(index);
    trigger.current = button ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    setOpened(true);
  }
  function close() {
    if (closing) return;
    setOrigin(active);
    setClosing(true);
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    motionTimer.current = setTimeout(() => { setOpened(false); setClosing(false); }, reduced ? 0 : 480);
  }
  useEffect(() => {
    const node = dialog.current;
    if (!node) return;
    if (opened && !node.open) node.showModal();
    else if (!opened && node.open) { node.close(); trigger.current?.focus({ preventScroll: true }); }
  }, [opened]);
  useEffect(() => () => { if (motionTimer.current) clearTimeout(motionTimer.current); }, []);
  useEffect(() => {
    const node = stage.current;
    if (!node) return;
    const wheel = (event: WheelEvent) => {
      const now = performance.now();
      const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
      if (Math.abs(delta) < 5) return;
      event.preventDefault();
      if (now - wheelAt.current < 390) return;
      wheelAt.current = now;
      setPosition(n => Math.round(n) + (delta > 0 ? 1 : -1));
    };
    node.addEventListener("wheel", wheel, { passive: false });
    return () => node.removeEventListener("wheel", wheel);
  }, []);
  function down(e: ReactPointerEvent<HTMLDivElement>) {
    if (!e.isPrimary || e.button !== 0) return;
    suppressClick.current = false;
    pointer.current = { id: e.pointerId, x: e.clientX, y: e.clientY, position: Math.round(position), moved: false };
  }
  function track(e: ReactPointerEvent<HTMLDivElement>) {
    const p = pointer.current;
    if (!p || p.id !== e.pointerId) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    if (!p.moved && Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy)) {
      p.moved = true; setDragging(true); suppressClick.current = true;
      e.currentTarget.setPointerCapture(e.pointerId);
    }
    if (p.moved) {
      const step = Math.max(100, Math.min(window.innerWidth * .24, 340));
      setPosition(p.position - dx / step);
    }
  }
  function end(e: ReactPointerEvent<HTMLDivElement>) {
    const p = pointer.current;
    pointer.current = null;
    if (!p) return;
    if (p.moved) {
      const delta = e.clientX - p.x;
      setDragging(false);
      if (Math.abs(positionRef.current - p.position) < .5 && Math.abs(delta) > 35) setPosition(p.position + (delta < 0 ? 1 : -1));
      else setPosition(Math.round(positionRef.current));
    }
  }
  function browse() { document.getElementById("playza-home-content")?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" }); }
  return <section className={styles.gallery} aria-label={ar ? "اختار رياضتك" : "Choose your sport"}>
    <header className={styles.galleryHeader}>
      <a href="/" className={styles.brand} aria-label="Playza"><img src="/logo.png" alt="Playza" width={1774} height={887} /></a>
      <nav className={styles.headerNav} aria-label={ar ? "التنقل" : "Navigation"}>
        <button type="button" className={styles.browse} onClick={browse}>{ar ? "استكشف بلايزا" : "Explore Playza"}</button>
        <button type="button" className={styles.language} onClick={toggleLang}>{ar ? "EN" : "عربي"}</button>
        <a href="/login" className={styles.signin}>{ar ? "دخول" : "Sign in"}</a>
      </nav>
    </header>
    <div className={styles.srOnly}><h2>{ar ? "اختار رياضتك" : "Choose your sport"}</h2></div>
    <div ref={stage} className={styles.stage} dir="ltr" data-dragging={dragging} onPointerDown={down} onPointerMove={track} onPointerUp={end} onPointerCancel={() => { pointer.current = null; setDragging(false); setPosition(n => Math.round(n)); }}
      onKeyDown={e => { if (e.key === "ArrowRight" || e.key === "ArrowLeft") { e.preventDefault(); move(e.key === "ArrowRight" ? 1 : -1); } }}
      aria-label={ar ? "معرض الرياضات ثلاثي الأبعاد" : "3D sports gallery"}>
      <div className={styles.floor} aria-hidden="true" />
      {sports.map((sport, index) => {
        const offset = relative(index, position), distance = Math.abs(offset);
        const angle = offset * .56;
        return <button id={sport.slug} key={sport.slug} ref={el => { cards.current[index] = el; }} type="button"
          className={styles.card} data-active={index === active} data-edge={distance > 2.15} data-wrap={wraps[index]}
          style={{ "--x": Math.sin(angle), "--z": 1 - Math.cos(angle), "--angle": `${-angle}rad`, "--distance": distance, "--layer": Math.round(100 - distance * 20), "--accent": sport.accent, "--art": `url("${sport.image}")` } as CSSProperties}
          aria-label={`${title(sport)} – ${index === active ? (ar ? "افتح الرياضة" : "Open sport") : (ar ? "اختار الرياضة" : "Select sport")}`}
          aria-current={index === active ? "true" : undefined}
          onClick={e => { if (suppressClick.current && e.detail !== 0) { suppressClick.current = false; return; } if (index === active) open(index, e.currentTarget); else select(index); }}>
          <span className={styles.poster}>
            <span className={styles.posterTop}><span>PLAYZA</span><span>0{index + 1} / 05</span></span>
            <span className={styles.posterTitle}>{sport.en}</span>
            <span className={styles.posterBottom}>{ar ? sport.arTag : sport.enTag}<span aria-hidden="true"><Arrow /></span></span>
          </span>
        </button>;
      })}
    </div>
    <div className={styles.controls} dir="ltr">
      <button type="button" className={styles.arrow} aria-label={ar ? "الرياضة السابقة" : "Previous sport"} onClick={() => move(-1)}>←</button>
      <div className={styles.caption} aria-live="polite" dir={ar ? "rtl" : "ltr"}>
        <h2>{title(current)}</h2>
        <span>{ar ? "اختار رياضتك" : "Choose your sport"}</span>
      </div>
      <button type="button" className={styles.arrow} aria-label={ar ? "الرياضة التالية" : "Next sport"} onClick={() => move(1)}>→</button>
    </div>
    <nav className={styles.dots} aria-label={ar ? "اختيار الرياضة" : "Select a sport"} dir="ltr">
      {sports.map((sport, index) => <button key={sport.slug} type="button" aria-label={title(sport)} aria-pressed={active === index} onClick={() => select(index)}><span /></button>)}
    </nav>
    <a className={styles.explore} href={href(current)} onClick={e => { e.preventDefault(); open(active, e.currentTarget); }}>{ar ? "اكتشف الرياضة" : "Explore sport"} <Arrow /></a>
    <button className={styles.scrollHint} type="button" onClick={browse}>{ar ? "تصفح الموقع" : "Browse site"} <span aria-hidden="true">↓</span></button>
    <noscript><nav>{sports.map(sport => <a key={sport.slug} href={href(sport)}>{title(sport)} </a>)}</nav></noscript>
    <dialog ref={dialog} className={styles.dialog} data-closing={closing} onCancel={e => { e.preventDefault(); close(); }} aria-labelledby="sport-gallery-detail">
      <div className={styles.detail} style={{ "--art": `url("${current.image}")`, "--accent": current.accent } as CSSProperties}>
        <div className={styles.detailTop}><a href="/" aria-label="Playza"><img src="/logo.png" alt="Playza" width={1774} height={887} /></a><button type="button" autoFocus onClick={close}>{ar ? "رجوع للرياضات" : "Back to sports"} <span aria-hidden="true">×</span></button></div>
        <div className={styles.detailCopy} dir={ar ? "rtl" : "ltr"}>
          <p>{ar ? current.arTag : current.enTag}</p>
          <h2 id="sport-gallery-detail">{title(current)}</h2>
          <a href={href(current)}>{ar ? "الماتشات والتدريب" : "Discover games & training"} <Arrow /></a>
        </div>
      </div>
    </dialog>
  </section>;
}
