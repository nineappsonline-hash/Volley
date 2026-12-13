"use client";

import { ArrowUpRight } from "lucide-react";
import { useI18n } from "@/lib/i18n";

const GOOGLE_PLAY_URL = "https://play.google.com/store/apps/details?id=com.playza.playza_app&pcampaignid=web_share";

/** Multicolor Google Play triangle — rendered inline, no external asset request. */
function GooglePlayMark({ className = "" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 48 48" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <path fill="#00D2FF" d="M9 4.5c-1.2.7-1.8 2-1.8 4v31c0 2 .6 3.4 1.8 4L27 24Z" />
      <path fill="#00E67A" d="M9 4.5 27 24l8-8L13 3.8c-1.8-1-3-.7-4 .7Z" />
      <path fill="#FFC532" d="m27 24 8-8 6.5 3.7c3 1.7 3 6.9 0 8.6L35 32Z" />
      <path fill="#FF526C" d="M9 43.5 27 24l8 8-22 12.2c-1.8 1-3 .7-4-.7Z" />
    </svg>
  );
}

/** Slim, bilingual Android-download strip on the main home page. */
export function AndroidAppHomeBanner() {
  const { lang } = useI18n();
  const ar = lang === "ar";

  return (
    <section
      aria-labelledby="playza-android-heading"
      dir={ar ? "rtl" : "ltr"}
      className="pz-download relative isolate my-5 overflow-hidden rounded-[20px] border border-[#425766]/50 bg-[#142635] text-white shadow-[0_8px_28px_rgba(36,10,65,0.16)] sm:my-3"
    >
      <div aria-hidden="true" className="pointer-events-none absolute -end-12 -top-28 h-64 w-64 rounded-full border-[42px] border-[#344b5b]/25" />
      <div aria-hidden="true" className="pointer-events-none absolute inset-y-0 start-1/3 w-1/3 bg-gradient-to-r from-transparent via-[#203544]/35 to-transparent" />
      <div className="relative flex min-h-[100px] flex-col justify-center gap-4 px-5 py-5 sm:min-h-[82px] sm:flex-row sm:items-center sm:gap-6 sm:px-8 sm:py-4 lg:min-h-[82px] lg:px-10">
        <div className="flex min-w-0 flex-1 items-center gap-3.5 sm:gap-5">
          <span className="flex h-[54px] w-[54px] shrink-0 items-center justify-center rounded-[15px] bg-white p-2 shadow-[0_3px_14px_rgba(0,0,0,.18)] sm:h-[64px] sm:w-[64px] sm:rounded-[18px] sm:p-2.5" aria-hidden="true">
            <GooglePlayMark className="h-full w-full" />
          </span>
          <div className="min-w-0">
            <p className="mb-1 text-[10px] font-extrabold uppercase tracking-[.13em] text-[#d4ff32] sm:text-[11px]">
              {ar ? "تطبيق Playza للأندرويد" : "PLAYZA FOR ANDROID"}
            </p>
            <h2 id="playza-android-heading" className="text-[clamp(19px,2.25vw,29px)] font-extrabold leading-tight tracking-tight text-white">
              {ar ? <>ماتشك الجاي <span className="text-[#d4ff32]">في جيبك!</span></> : <>Your next game. <span className="text-[#d4ff32]">In your pocket.</span></>}
            </h2>
            <p className="mt-1 text-[12px] leading-5 text-[#c4d3de] sm:text-sm">
              {ar ? "اكتشف الماتشات واحجز مكانك بسهولة من التطبيق." : "Find games, book your spot and play more."}
            </p>
          </div>
        </div>
        <a
          href={GOOGLE_PLAY_URL}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={ar ? "حمّل تطبيق Playza من Google Play، يفتح في نافذة جديدة" : "Download Playza from Google Play, opens in a new tab"}
          className="inline-flex min-h-[48px] w-full shrink-0 items-center justify-center gap-3 rounded-xl bg-[#d4ff32] px-5 py-3 text-base font-extrabold text-[#081622] transition-colors hover:bg-[#ddff73] focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-4 focus-visible:outline-white sm:w-auto sm:min-w-[208px]"
        >
          <GooglePlayMark className="h-[22px] w-[22px]" />
          <span>{ar ? "حمّل من Google Play" : "Get it on Google Play"}</span>
          <ArrowUpRight className={ar ? "h-4 w-4 -scale-x-100" : "h-4 w-4"} aria-hidden="true" />
        </a>
      </div>
    </section>
  );
}
