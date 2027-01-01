"use client";

import dashboardStyles from "@/components/dashboard/member-home.module.css";
import { authLink } from "@/lib/auth-redirect";
import { usePathname, useSearchParams, useRouter } from "next/navigation";
import Link from "next/link";
import { useMemo, useState } from "react";
import { LogOut, Menu, UserRound, Home, CalendarDays, GraduationCap, Trophy, TrendingUp } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import {sumApprovalCounts,useAdminApprovalCounts} from "@/lib/admin-approval-counts";
import {ApprovalCountBadge} from "@/components/super-admin/approval-count-badge";
import { Sidebar } from "@/components/layout/sidebar";
import { LanguageToggle } from "@/components/layout/language-toggle";
import { Notifications } from "@/components/layout/notifications";
import { useI18n } from "@/lib/i18n";
import type { Role } from "@/lib/types";
import { useAuth } from "@/lib/auth";
import { ProfileAvatar } from "@/components/shared/profile-avatar";
import { AppLogo } from "@/components/shared/app-logo";

interface TopbarProps {
  guest?: boolean;
  role: Role;
  navigationRole?: Role;
  name: string;
  username: string;
  avatarUrl?: string | null;
  avatarId?: string | null;
  memberPlan?: "free" | "premium";
  isCoach?: boolean;
  hasAcademyWorkspace?: boolean;
  academy?: {
    plan: string;
    isTrial: boolean;
    trialEndsAt: string | null;
  } | null;
}

export function Topbar({ guest = false, role, navigationRole = role, name, username, avatarUrl, avatarId, memberPlan, isCoach, hasAcademyWorkspace, academy }: TopbarProps) {
  const { t, lang } = useI18n();
  const adminCounts=useAdminApprovalCounts(!guest&&role==="super_admin"&&navigationRole==="super_admin");
  const pendingReviews=adminCounts.isError?undefined:sumApprovalCounts(adminCounts.data);
  const [menuOpen, setMenuOpen] = useState(false);
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const loginHref = authLink("/login", `${pathname}${searchParams.size ? `?${searchParams}` : ""}`);
  const { signOut } = useAuth();

  const trialDaysLeft = useMemo(() => {
    if (!academy || !academy.isTrial || !academy.trialEndsAt) return null;
    const endsAt = new Date(academy.trialEndsAt);
    const days = Math.ceil((endsAt.getTime() - Date.now()) / (1000 * 60 * 60 * 24));
    return days <= 0 ? 0 : days;
  }, [academy]);

  const planLabel = academy ? t(`plan_${academy.plan}` as any) : "";

  const handleSignOut = async () => {
    await signOut();
    router.push("/login");
    router.refresh();
  };

  return (
    <header data-playza-member-header={navigationRole === "member" ? "" : undefined} className={`pwa-pad-top sticky top-0 z-40 border-b backdrop-blur-md ${navigationRole === "member" ? `${dashboardStyles.mobileTopbar} !bg-[#00241e] !border-[#286256] !text-white` : "bg-card/95"}`}>
      <div className="flex h-14 items-center gap-1.5 px-2 sm:gap-3 sm:px-6">
      <Sheet open={menuOpen} onOpenChange={setMenuOpen}>
        <SheetTrigger asChild>
          <Button variant="ghost" size="icon" className="relative lg:hidden" aria-label={(lang === "ar" ? "افتح القائمة" : "Open navigation")+(!guest&&role==="super_admin"&&navigationRole==="super_admin"?(adminCounts.isError?(lang==="ar"?"؛ العدد غير متاح":"; count unavailable"):pendingReviews?(lang==="ar"?`؛ ${pendingReviews} طلبات تحتاج مراجعة`:`; ${pendingReviews} requests needing review`):""):"")}>
            <Menu className="h-5 w-5" />
            {!guest&&role==="super_admin"&&navigationRole==="super_admin"&&<ApprovalCountBadge className="absolute -end-1 -top-1" count={pendingReviews} unavailable={adminCounts.isError}/> }
          </Button>
        </SheetTrigger>
        <SheetContent side={lang === "ar" ? "right" : "left"} className="w-72 p-0" aria-describedby={undefined}>
          <SheetTitle className="sr-only">{lang === "ar" ? "القائمة الرئيسية" : "Main navigation"}</SheetTitle>
          <Sidebar guest={guest} onNavigate={() => setMenuOpen(false)} role={navigationRole} name={name} memberPlan={memberPlan} isCoach={isCoach} hasAcademyWorkspace={hasAcademyWorkspace} />
        </SheetContent>
      </Sheet>

      {/* Members have no persistent sidebar, so the wordmark doubles as their
          only always-visible way back to the dashboard. */}
      {navigationRole === "member" && (
        <Link href={guest ? "/" : "/dashboard"} aria-label={lang === "ar" ? "الصفحة الرئيسية" : "Go to dashboard"} className="rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <AppLogo className="h-8 w-auto sm:h-10" />
        </Link>
      )}

      {navigationRole === "member" && <nav className="mx-auto hidden items-center gap-2 lg:flex" aria-label={lang === "ar" ? "القائمة الرئيسية" : "Main navigation"}>{(guest ? [
        { href: "/games", icon: CalendarDays, en: "Games", ar: "الماتشات" },
        { href: "/courts", icon: Home, en: "Courts", ar: "الملاعب" },
        { href: "/academies", icon: GraduationCap, en: "Academies", ar: "الأكاديميات" },
        { href: "/tournaments", icon: Trophy, en: "Tournaments", ar: "البطولات" },
        { href: "/shop", icon: TrendingUp, en: "Shop", ar: "المتجر" },
      ] : [
        { href: "/dashboard", icon: Home, en: "Discover", ar: "اكتشف" },
        { href: "/dashboard/games", icon: CalendarDays, en: "My Games", ar: "ماتشاتي" },
        { href: "/dashboard/academies", icon: GraduationCap, en: "Academies", ar: "الأكاديميات" },
        { href: "/dashboard/tournaments", icon: Trophy, en: "Tournaments", ar: "البطولات" },
        { href: "/profile#evaluations", icon: TrendingUp, en: "Player Development", ar: "تطور اللاعب" },
      ]).map(({ href, icon: Icon, en, ar }) => <Link key={href} href={href} aria-current={pathname === href ? "page" : undefined} className={`relative flex min-h-11 items-center gap-2 rounded-md px-3 py-2 text-sm font-semibold transition-colors hover:bg-[#07594c] hover:text-[#e4e526] ${pathname === href ? "bg-[#07594c] text-[#e4e526]" : "text-white"}`}>{!guest && <Icon size={19} />}{lang === "ar" ? ar : en}</Link>)}</nav>}
      <div className="ms-auto flex items-center gap-1">
        {role === "admin" && academy && (
          <span
            className="hidden items-center rounded-full border border-primary/20 bg-primary/10 px-3 py-1 text-xs font-medium text-primary sm:inline-flex"
            title={academy.isTrial ? "Trial" : undefined}
          >
            {academy.isTrial && trialDaysLeft !== null
              ? trialDaysLeft > 0
                ? t("topbar_trial_left").replace("{plan}", planLabel).replace("{n}", String(trialDaysLeft)).replace("{s}", trialDaysLeft === 1 ? "" : "s")
                : t("topbar_trial_expired").replace("{plan}", planLabel)
              : planLabel}
          </span>
        )}
        {!guest && role !== "super_admin" && <Notifications />}
        <LanguageToggle />
        {guest ? <Button asChild size="sm" className="min-h-11 whitespace-nowrap rounded-md !bg-[#e4e526] !text-[#003c33] px-3"><Link href={loginHref}>{lang === "ar" ? "دخول" : "Sign in"}</Link></Button> : <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              aria-label={lang === "ar" ? "قائمة الحساب" : "Account menu"}
              className="gap-2 rounded-full pe-1 ps-1 sm:pe-2"
            >
              <ProfileAvatar name={name} url={avatarUrl} avatarId={avatarId} className="!flex !h-9 !w-9 shrink-0 rounded-full border border-[#65a397] bg-[#dcece8]" fallbackClassName="!flex !h-full !w-full bg-[#07594c] text-sm font-bold text-white" />
              <span className="hidden text-sm font-medium sm:inline">
                {name.split(" ")[0]}
              </span>
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-52">
            <DropdownMenuLabel>
              <p className="truncate font-medium">{name}</p>
              {username && (
                <p className="truncate text-xs font-normal text-primary">
                  @{username}
                </p>
              )}
              <p className="text-xs font-normal text-muted-foreground">
                {role === "super_admin" ? t("role_super_admin") : role === "admin" ? t("role_admin") : role === "playground_owner" ? t("role_playground_owner") : t("role_member")}
              </p>
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            {role === "member" && (
              <DropdownMenuItem onClick={() => router.push("/profile")}>
                <UserRound />
                {t("nav_profile")}
              </DropdownMenuItem>
            )}
            <DropdownMenuItem
              className="text-destructive focus:text-destructive"
              onClick={handleSignOut}
            >
              <LogOut />
              {t("common_logout")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>}
      </div>
      </div>
    </header>
  );
}
