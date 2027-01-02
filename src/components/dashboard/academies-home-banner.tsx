"use client";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import styles from "./academies-home-banner.module.css";

export function AcademiesHomeBanner({ showOwnerRegistration = false }: { showOwnerRegistration?: boolean } = {}) {
  const { lang } = useI18n();
  const ar = lang === "ar";
  return <section className={styles.section} dir={ar ? "rtl" : "ltr"} aria-labelledby="academy-home-banner-title">
    <div className={styles.copy}>
      <h2 id="academy-home-banner-title">{ar ? <>أكاديميات <em>وتدريب</em></> : <>Academies <em>&amp; Training</em></>}</h2>
      <p>{ar ? "انضم لأفضل أكاديميات الكرة الطائرة وكرة السلة والتنس." : "Join top academies for volleyball, basketball and tennis."}</p>
      <div className={styles.actions}>
        <Link href="/academies" className={styles.cta}>{ar ? "اكتشف الأكاديميات" : "Explore Academies"}<ArrowUpRight size={20} aria-hidden="true"/></Link>
        {showOwnerRegistration && <Link href="/signup/tenant" className={styles.ownerCta}>{ar ? "سجّل أكاديميتك" : "Register your academy"}<ArrowUpRight size={18} aria-hidden="true"/></Link>}
      </div>
    </div>
    <div className={styles.art} aria-hidden="true"><span/><span/><span/></div>
  </section>;
}
