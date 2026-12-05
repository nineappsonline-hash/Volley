"use client";

import { ArrowUpRight, Download, Smartphone, Volleyball } from "lucide-react";
import { useI18n } from "@/lib/i18n";

const GOOGLE_PLAY_URL = "https://play.google.com/store/apps/details?id=com.playza.playza_app&pcampaignid=web_share";

/** A responsive, accessible Google Play promotion for the main home page. */
export function AndroidAppHomeBanner() {
  const { lang } = useI18n();
  const ar = lang === "ar";

  return (
    <section
      aria-labelledby="playza-android-heading"
      className="relative isolate my-6 overflow-hidden rounded-[24px] bg-[#341160] text-white shadow-[0_14px_42px_rgba(52,17,96,0.15)] sm:my-9 lg:rounded-[30px]"
      dir={ar ? "rtl" : "ltr"}
    >
      <div className="pointer-events-none absolute -end-20 -top-32 h-80 w-80 rounded-full border-[54px] border-[#6937a0]/45" aria-hidden="true" />
      <div className="pointer-events-none absolute -bottom-52 start-1/4 h-80 w-80 rounded-full bg-[#632d99]/70 blur-3xl" aria-hidden="true" />
      <div className="relative flex min-h-[245px] items-center justify-between gap-4 px-6 py-8 sm:px-10 sm:py-10 lg:min-h-[300px] lg:px-14">
        <div className="relative z-10 min-w-0 max-w-[670px] flex-1">
          <div className="mb-4 inline-flex items-center gap-2 rounded-full border border-[#caff32]/35 bg-[#caff32]/10 px-3 py-1.5 text-[11px] font-bold tracking-wide text-[#d6ff6f] sm:text-xs">
            <Smartphone size={15} aria-hidden="true" />
            {ar ? "تطبيق بلايزا للأندرويد" : "PLAYZA FOR ANDROID"}
          </div>
          <h2 id="playza-android-heading" className="max-w-[620px] text-[clamp(25px,4vw,43px)] font-extrabold leading-[1.22] tracking-tight text-white">
            {ar ? <>ماتشك الجاي <span className="text-[#caff32]">في جيبك.</span></> : <>Your next game. <span className="text-[#caff32]">In your pocket.</span></>}
          </h2>
          <p className="mt-3 max-w-[480px] text-sm leading-7 text-[#ede0ff] sm:text-base">
            {ar ? "اكتشف ماتشات الفولي والباسكت، احجز مكانك، وتابع حجوزاتك بسهولة من تطبيق Playza." : "Find volleyball and basketball games, book your spot and keep up with your bookings — right from Playza."}
          </p>
          <a
            href={GOOGLE_PLAY_URL}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={ar ? "حمّل تطبيق Playza من Google Play (يفتح في نافذة جديدة)" : "Get Playza on Google Play (opens in a new tab)"}
            className="mt-6 inline-flex min-h-[50px] items-center justify-center gap-3 rounded-xl bg-[#caff32] px-5 py-3 text-sm font-extrabold text-[#281044] shadow-[0_5px_0_rgba(15,5,30,0.17)] transition-transform hover:-translate-y-0.5 hover:bg-[#d8ff72] focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-4 focus-visible:outline-white sm:text-base"
          >
            <Download size={20} aria-hidden="true" />
            <span>{ar ? "حمّل التطبيق من Google Play" : "Get it on Google Play"}</span>
            <ArrowUpRight size={18} aria-hidden="true" className={ar ? "-scale-x-100" : ""} />
          </a>
          <p className="mt-3 text-xs font-medium text-[#d6c4ed]">{ar ? "متاح لأجهزة أندرويد" : "Available on Android"}</p>
        </div>

        <div className="pointer-events-none relative hidden w-[215px] shrink-0 justify-center self-stretch sm:flex lg:w-[310px]" aria-hidden="true">
          <div className="absolute top-1/2 h-[235px] w-[235px] -translate-y-1/2 rounded-full bg-[#caff32]/15 blur-2xl lg:h-[295px] lg:w-[295px]" />
          <div className="relative my-auto w-[168px] rotate-[9deg] rounded-[32px] border-[6px] border-[#191127] bg-[#170d2a] p-[5px] shadow-[20px_24px_40px_rgba(0,0,0,0.33)] lg:w-[203px]">
            <div className="relative overflow-hidden rounded-[23px] bg-gradient-to-b from-[#6021a0] to-[#261043] px-4 pb-7 pt-9">
              <div className="absolute start-1/2 top-2 h-3 w-[55px] -translate-x-1/2 rounded-full bg-[#170d2a]" />
              <div className="text-xs font-extrabold tracking-tight text-white lg:text-sm">Play<span className="text-[#caff32]">za</span></div>
              <div className="mt-5 text-[11px] font-bold leading-snug text-white lg:text-sm">{ar ? "ماتشك الجاي هنا!" : "Your next game!"}</div>
              <div className="mt-3 rounded-2xl bg-[#caff32] p-3 text-[#2b1049]">
                <Volleyball className="mx-auto h-14 w-14 lg:h-[72px] lg:w-[72px]" strokeWidth={1.4} />
                <div className="mt-2 h-2 w-full rounded-full bg-[#482077]/25" />
                <div className="mt-1.5 h-2 w-3/4 rounded-full bg-[#482077]/20" />
              </div>
              <div className="mt-3 space-y-2">
                <div className="h-8 rounded-lg bg-white/15" />
                <div className="h-8 rounded-lg bg-white/10" />
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
