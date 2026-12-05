"use client";

import Link from "next/link";
import { AppLogo } from "@/components/shared/app-logo";
import { useI18n } from "@/lib/i18n";
import { ArrowUpRight } from "lucide-react";

const sections = [
  {
    en: "Explore", ar: "اكتشف",
    links: [
      { href: "/games", en: "Games", ar: "الماتشات" },
      { href: "/courts", en: "Courts", ar: "الملاعب" },
      { href: "/academies", en: "Academies", ar: "الأكاديميات" },
      { href: "/tournaments", en: "Tournaments", ar: "البطولات" },
    ],
  },
  {
    en: "Playza", ar: "بلايزا",
    links: [
      { href: "/list-your-court", en: "List your court", ar: "أضف ملعبك" },
      { href: "/academy-management", en: "For academy owners", ar: "لأصحاب الأكاديميات" },
      { href: "/faq", en: "FAQs", ar: "أسئلة شائعة" },
      { href: "/shop", en: "Playza Shop", ar: "متجر بلايزا" },
    ],
  },
] as const;

export function PlayzaFooter({ fullBleed = false }: { fullBleed?: boolean } = {}) {
  const { lang, dir } = useI18n();
  const ar = lang === "ar";
  return (
    <footer
      data-playza-footer
      dir={dir}
      className={`min-w-0 max-w-none border-t border-[#64417f]/50 bg-[#10091b] pb-[calc(6rem+env(safe-area-inset-bottom))] text-[#f8f2ff] lg:pb-0 ${fullBleed
        // On phones the parent page has 16px horizontal padding. Expand by that
        // padding on both sides instead of using w-screen + left/translate
        // (which overflows RTL pages and leaves white space on the right).
        ? "-mx-4 w-[calc(100%+2rem)] sm:-mx-6 sm:w-[calc(100%+3rem)] lg:relative lg:left-1/2 lg:mx-0 lg:w-screen lg:-translate-x-1/2"
        : "mt-12 w-full"}`}
    >
      <div className="mx-auto grid w-full max-w-[1600px] grid-cols-2 gap-x-4 gap-y-4 px-4 pb-4 pt-5 sm:grid-cols-[1.6fr_1fr_1fr] sm:gap-8 sm:px-8 sm:pb-8 sm:pt-12">
        <div className="col-span-2 flex min-w-0 items-center gap-3 sm:col-span-1 sm:block sm:max-w-sm">
          <Link href="/" aria-label="Playza" className="inline-flex shrink-0 rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#ccff00]">
            <AppLogo className="h-auto w-20 sm:w-32" />
          </Link>
          <p className="min-w-0 text-xs leading-5 text-[#d6c8e2] sm:mt-4 sm:text-sm sm:leading-7">
            {ar ? "دور على ماتش، احجز ملعب، أو اكتشف أكاديمية." : "Find a game, book a court, or explore an academy."}
          </p>
        </div>
        {sections.map(section => (
          <nav key={section.en} aria-label={section[lang]} className="min-w-0">
            <h2 className="mb-2 text-xs font-extrabold text-[#ccff00] sm:mb-4 sm:text-sm">{section[lang]}</h2>
            <div className="grid gap-2 sm:gap-3">
              {section.links.map(link => (
                <Link key={link.href} href={link.href} className="w-fit max-w-full text-xs font-medium leading-5 text-[#e2d5ed] transition-colors hover:text-[#ccff00] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#ccff00] sm:text-sm">
                  {link[lang]}
                </Link>
              ))}
            </div>
          </nav>
        ))}
      </div>
      <div className="mx-auto flex w-full max-w-[1600px] flex-wrap items-center justify-between gap-2 border-t border-[#64417f]/40 px-4 py-3 text-[11px] text-[#bcaaca] sm:px-8 sm:py-5 sm:text-xs">
        <span dir="ltr">© {new Date().getFullYear()} Playza</span>
        <a href="https://nineapps.online" rel="nofollow" className="inline-flex items-center gap-1 hover:text-[#ccff00]">{ar ? "تطوير Nine Apps" : "Developed by Nine Apps"} <ArrowUpRight size={12} aria-hidden="true" /></a>
        <Link href="/faq" className="inline-flex items-center gap-1 hover:text-[#ccff00]">
          {ar ? "محتاج مساعدة؟" : "Need help?"} <ArrowUpRight size={13} aria-hidden="true" />
        </Link>
      </div>
    </footer>
  );
}
