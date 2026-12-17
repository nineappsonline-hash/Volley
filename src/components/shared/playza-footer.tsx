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
  return <footer dir={dir} className={`${fullBleed ? "relative left-1/2 w-[100vw] max-w-[100vw] -translate-x-1/2" : "mt-12"} border-t border-[#367568] bg-[#002d26] text-[#f4f7fa]`}>
    <div className="mx-auto grid w-full max-w-[1600px] grid-cols-2 gap-x-5 gap-y-5 px-4 py-6 sm:grid-cols-[1.6fr_1fr_1fr] sm:gap-6 sm:px-8 sm:pt-7">
      <div className="col-span-2 max-w-sm sm:col-span-1">
        <Link href="/" aria-label="Playza" className="inline-flex rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#e4e526]">
          <AppLogo className="h-auto w-32" />
        </Link>
        <p className="mt-2 text-xs leading-6 text-[#dcece8]">{ar ? "اختار ماتش أو ملعب أو مكان تتمرن فيه، واحجز من بلايزا." : "Find and book games, courts and training in one place."}</p>
      </div>
      {sections.map(section => <nav key={section.en} aria-label={section[lang]}>
        <h2 className="mb-3 text-sm font-bold text-white">{section[lang]}</h2>
        <div className="grid gap-2.5">
          {section.links.map(link => <Link key={link.href} href={link.href} className="w-fit text-sm font-medium text-[#dcece8] transition-colors hover:text-[#e4e526] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#e4e526]">{link[lang]}</Link>)}
        </div>
      </nav>)}
    </div>
    <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-3 border-t border-[#367568]/70 px-4 py-3 text-xs text-[#b6d5cd] sm:px-8">
      <span dir="ltr">© {new Date().getFullYear()} Playza</span>
      <a href="https://nineapps.online" rel="nofollow" className="inline-flex items-center gap-1 hover:text-[#e4e526]">{ar ? "تطوير Nine Apps" : "Developed by Nine Apps"} <ArrowUpRight size={12} aria-hidden="true" /></a>
      <Link href="/faq" className="inline-flex items-center gap-1.5 hover:text-[#e4e526]">{ar ? "محتاج مساعدة؟" : "Need help?"} <ArrowUpRight size={13} aria-hidden="true" /></Link>
    </div>
  </footer>;
}
