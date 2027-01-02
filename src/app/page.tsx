import { LANDING_TITLE, LANDING_DESCRIPTION, LANDING_KEYWORDS, landingPageJsonLd } from "@/lib/landing-content";
import { getPublicGames } from "@/lib/public-games";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { SportGallery } from "@/components/dashboard/sport-gallery";
import { GuestDashboard } from "@/components/dashboard/guest-dashboard";
import { guestGameCard } from "@/lib/guest-games";
import { Topbar } from "@/components/layout/topbar";
import { MemberBottomNavigation } from "@/components/layout/member-bottom-navigation";
import { createClient } from "@/lib/supabase/server";
import { cookies } from "next/headers";
import { applicationPreviewEnabled } from "@/lib/cloudflare/application-mode";
import { applicationSession } from "@/lib/cloudflare/application-session";
import {
  OG_IMAGE,
  SITE_URL,
  breadcrumbsJsonLd,
  jsonLdStringify,
  organizationJsonLd,
  softwareAppJsonLd,
  websiteJsonLd,
} from "@/lib/seo";

export const metadata: Metadata = {
  title: { absolute: LANDING_TITLE },
  description: LANDING_DESCRIPTION,
  keywords: LANDING_KEYWORDS,
  alternates: {
    canonical: "/",
  },
  openGraph: {
    title: LANDING_TITLE,
    description: LANDING_DESCRIPTION,
    url: SITE_URL,
    siteName: "Playza",
    images: [{ url: OG_IMAGE, width: 1200, height: 630 }],
    locale: "en_US",
    alternateLocale: ["ar_EG"],
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: LANDING_TITLE,
    description: LANDING_DESCRIPTION,
    images: [OG_IMAGE],
  },
};

export default async function HomePage() {
  // Render the exact guest dashboard as our indexable homepage.
  // Authenticated players continue to their personalized dashboard. A cookie
  // only triggers a verified getUser() check; it is never treated as proof.
  // The installed PWA and Android wrapper reopen at "/". Native Cloudflare
  // sessions use an HttpOnly cookie, not the legacy Supabase browser token.
  // Always verify using the active backend instead of assuming a missing
  // Supabase cookie means the returning player has signed out.
  const user = applicationPreviewEnabled()
    ? (await applicationSession())?.user
    : cookies().getAll().some(({name})=>/^sb-[a-z0-9_-]+-auth-token(?:\.\d+)?$/i.test(name))
      ? (await createClient().auth.getUser()).data.user : null;
  if (user) redirect("/dashboard");
  const publicGames = await getPublicGames();


  const jsonLd = [
    organizationJsonLd(),
    websiteJsonLd(),
    landingPageJsonLd(SITE_URL),
    softwareAppJsonLd(),
    breadcrumbsJsonLd([{ name: "Home", url: SITE_URL }]),
  ];

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: jsonLdStringify({ "@graph": jsonLd }) }}
      />
      <div className="arena-player min-h-screen bg-background pb-0">
        <SportGallery />
        <Topbar role="member" name="" username="" guest />
        <div id="playza-home-content" className="mx-auto w-full max-w-[1600px] scroll-mt-16 p-4 pb-0 sm:p-6 sm:pb-0 lg:p-8 lg:pb-0">
          <GuestDashboard games={publicGames.map(guestGameCard)} />
        </div>
        <MemberBottomNavigation guest />
      </div>
    </>
  );
}
