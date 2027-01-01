"use client";
import { TournamentsClient } from "@/components/tournaments/tournaments-client";
import {useCloudflareApplication} from "@/lib/cloudflare/application-client";


import Link from "next/link";
import { ArrowUpRight, Building2, Users, LandPlot, Trophy, Sparkles, Volleyball, Ticket, BarChart3, Mail, CreditCard, HandCoins, Gamepad2, Star } from "lucide-react";
import {useAdminApprovalCounts,sumApprovalCounts,approvalSections,type ApprovalCountKey} from "@/lib/admin-approval-counts";
import {ApprovalCountBadge} from "./approval-count-badge";
import { PlatformRecords } from "./platform-records";
import { PlatformAnalytics } from "./platform-analytics";
import { AcademyEditDialog } from "./academy-edit-dialog";
import { AcademyLogo, AcademyLogoDialog } from "@/components/academies/academy-logo";
import { ApprovalsPage } from "./approvals-page";
import { AcademyTrainingPaymentApprovals } from "@/components/academies/training-booking";
import { ShareIconButton, academyShareTarget } from "@/components/academies/academy-share";
import { matchesAdminSearch } from "@/lib/admin-record-search";
import { MessagesPage } from "./messages-page";
import { useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { format } from "date-fns";
import { toast } from "sonner";
import {
  CalendarClock,
  CheckCircle2,
  Crown,
  ExternalLink,
  Flag,
  ImagePlus,
  Megaphone,
  Pencil,
  Plus,
  Shield,
  ShieldAlert,
  XCircle,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { EmptyState } from "@/components/shared/empty-state";
import { Reveal } from "@/components/shared/reveal";

import type { Academy } from "@/lib/types";
import { useI18n } from "@/lib/i18n";

import {
  useSuperAdminStats, useAllAcademies,
  useCommunityMembers,
  useConvertToPaid,
  useExtendTrial,
  useReports,
  useResolveReport,
  useSendBroadcast,
  useSetAcademyPlan,
} from "@/lib/queries";

type AcademyPlan = "starter" | "plus" | "elite";

const PLAN_ORDER: AcademyPlan[] = ["starter", "plus", "elite"];

export function SuperAdminDashboard() {
  const cloudflare=useCloudflareApplication();
  const { t, lang } = useI18n();

  const searchParams = useSearchParams();
  const tab = searchParams.get("tab");
  const ar=lang==="ar";
  if (tab === "Approvals") return <ApprovalsPage />;
  if (tab === "Messages") return <MessagesPage />;
  if(cloudflare&&tab==="Tournaments")return <TournamentsClient platformAdmin/>;
  if (!tab || ["Plans","Broadcast","Reports"].includes(tab)) return <Management tab={tab} />;
  const current=destinations.find(item=>item.id===tab);
  return <div className="sa-stack">
    <div className="sa-heading"><Link href="/admin">{ar?"الرئيسية":"Dashboard"}</Link>
      <h1>{current ? ar ? current.ar : current.en : t("super_admin_title")}</h1>
    </div>
    {tab==="Analytics"? <PlatformAnalytics/> : tab==="Training"? <AcademyTrainingPaymentApprovals/> : <PlatformRecords key={tab}/>}
  </div>;
}

function Management({tab}:{tab:string|null}) {
  const cloudflare=useCloudflareApplication();
  const { t, lang, locale } = useI18n();
  const { data: academies, isLoading } = useAllAcademies();
  const extendTrial = useExtendTrial();
  const convertToPaid = useConvertToPaid();
  const { data: reports } = useReports();
  const { data: members } = useCommunityMembers();
  const resolve = useResolveReport();
  const setAcademyPlan = useSetAcademyPlan();
  const [academySearch, setAcademySearch] = useState("");
  const [onlyOpen, setOnlyOpen] = useState(true);
  const [editing, setEditing] = useState<Academy | null>(null);
  const [logoAcademy, setLogoAcademy] = useState<Academy | null>(null);
  const sendBroadcast = useSendBroadcast();
  const [broadcastTitle, setBroadcastTitle] = useState("");
  const [broadcastBody, setBroadcastBody] = useState("");
  const [broadcastLink, setBroadcastLink] = useState("");

  const memberName = (id: string) =>
    (members ?? []).find((m) => m.id === id)?.name ?? id.slice(0, 8);
  const memberHandle = (id: string) => {
    const u = (members ?? []).find((m) => m.id === id)?.username;
    return u ? `@${u}` : null;
  };

  const stats = useMemo(() => {
    const list = academies ?? [];
    const now = new Date();
    const total = list.length;
    const trials = list.filter((a) => a.is_trial);
    const activeTrials = trials.filter(
      (a) => a.trial_ends_at && new Date(a.trial_ends_at) > now
    );
    const expiredTrials = trials.filter(
      (a) => a.trial_ends_at && new Date(a.trial_ends_at) <= now
    );
    const paid = list.filter((a) => !a.is_trial);
    return { total, trials: trials.length, activeTrials: activeTrials.length, expiredTrials: expiredTrials.length, paid: paid.length };
  }, [academies]);

  const handleExtend = async (academyId: string, days: number) => {
    try {
      await extendTrial.mutateAsync({ academy_id: academyId, days });
      toast.success(t("super_admin_trial_extended"));
    } catch {
      toast.error(t("common_error"));
    }
  };

  const handleConvert = async (academyId: string) => {
    try {
      await convertToPaid.mutateAsync(academyId);
      toast.success(t("super_admin_converted"));
    } catch {
      toast.error(t("common_error"));
    }
  };

  const handleSetPlan = async (academyId: string, plan: AcademyPlan) => {
    try {
      await setAcademyPlan.mutateAsync({ academyId, plan });
      toast.success(t("super_admin_plan_updated"));
    } catch {
      toast.error(t("common_error"));
    }
  };

  const handleBroadcast = async () => {
    if (!broadcastTitle.trim()) {
      toast.error(t("super_admin_broadcast_title_required"));
      return;
    }
    if (!window.confirm((lang === "ar" ? "إرسال الإشعار لكل المستخدمين؟" : "Send this notification to all users?") + "\n\n" + broadcastTitle.trim() + "\n" + broadcastBody.trim())) return;
    try {
      const n = await sendBroadcast.mutateAsync({
        title: broadcastTitle.trim(),
        body: broadcastBody.trim(),
        link: broadcastLink.trim() || null,
      });
      toast.success(cloudflare?(lang==="ar"?`تمت جدولة الإشعار لـ ${n} مستخدم؛ لم يتم تأكيد التسليم بعد.`:`Queued for ${n} users; delivery not confirmed yet.`):t("super_admin_broadcast_sent").replace("{n}", String(n)));
      setBroadcastTitle("");
      setBroadcastBody("");
      setBroadcastLink("");
    } catch {
      toast.error(t("common_error"));
    }
  };

  const getAcademyStatus = (academy: any) => {
    if (!academy.is_trial) return "paid";
    if (!academy.trial_ends_at) return "trial";
    return new Date(academy.trial_ends_at) > new Date() ? "active_trial" : "expired";
  };

  const getTrialDaysLeft = (academy: any) => {
    if (!academy.trial_ends_at) return null;
    const diff = Math.ceil(
      (new Date(academy.trial_ends_at).getTime() - Date.now()) / (1000 * 60 * 60 * 24)
    );
    return Math.max(0, diff);
  };


  const ar = lang === "ar";
  const openCount = reports?.filter(r => r.status === "open").length;
  if (!tab) return <Overview expired={academies ? stats.expiredTrials : undefined} open={openCount} />;
  const current = destinations.find(item => item.id === tab);
  const filteredAcademies = academies?.filter(a => matchesAdminSearch(academySearch,[a.name,a.id]));
  return <div className="sa-stack">
    <div className="sa-heading"><Link href="/admin">{ar ? "الرئيسية" : "Dashboard"}</Link>
    <h1>{current ? ar ? current.ar : current.en : t("super_admin_title")}</h1></div>
    {tab === "Plans" ? <>
      <Reveal>
        <div className="grid gap-4 min-[420px]:grid-cols-2 lg:grid-cols-4">
          {[
            { label: t("super_admin_all_academies"), value: stats.total, icon: Crown, color: "from-brand to-brand-900" },
            { label: t("super_admin_active"), value: stats.paid, icon: CheckCircle2, color: "from-brand to-brand-900" },
            { label: t("super_admin_trial"), value: stats.activeTrials, icon: CalendarClock, color: "from-orange-900 to-amber-800" },
            { label: t("super_admin_expired"), value: stats.expiredTrials, icon: ShieldAlert, color: "from-rose-900 to-red-800" },
          ].map(({ label, value, icon: Icon }) => <Card key={label} className="relative isolate overflow-hidden rounded-2xl border bg-card text-card-foreground shadow-sm">
            <Icon aria-hidden="true" className="absolute -bottom-4 -end-3 -z-10 h-28 w-28 -rotate-12 text-muted-foreground/10" strokeWidth={1} />
            <CardContent className="space-y-3 p-5">
              <Icon aria-hidden="true" className="h-6 w-6 text-foreground" />
              <p className="text-sm font-medium text-muted-foreground">{label}</p>
              <p className="text-3xl font-extrabold tabular-nums">{isLoading ? "—" : value}</p>
            </CardContent>
          </Card>)}
        </div>
      </Reveal>

      {/* Academies table */}
      {isLoading ? (
        <Card>
          <CardContent className="p-6">
            <div className="h-48 animate-pulse rounded bg-muted" />
          </CardContent>
        </Card>
      ) : !academies || academies.length === 0 ? (
        <EmptyState message={t("super_admin_all_academies")} icon={Crown} />
      ) : (
        <Reveal index={1}>
        <Card className="overflow-hidden rounded-2xl">
          <CardHeader className="relative mb-4 overflow-hidden bg-gradient-to-br from-brand to-brand-900 py-5 text-white">
            <Sparkles aria-hidden="true" className="pointer-events-none absolute -end-2 top-1 h-24 w-24 text-white/10" />
          <CardTitle className="relative flex flex-wrap items-center gap-2 text-base">
              <Crown className="h-6 w-6 text-amber-200" />
              {t("super_admin_all_academies")}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <input type="search" className="sa-search" aria-label={ar ? "بحث الأكاديميات" : "Search academies"} placeholder={ar ? "اسم الأكاديمية أو رقمها" : "Academy name or ID"} value={academySearch} onChange={e=>setAcademySearch(e.target.value)} />
            {!filteredAcademies?.length && <p role="status">{ar ? "لا توجد نتائج" : "No matching academies"}</p>}
            <div className="rounded-xl border">
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead>{t("super_admin_academy_name")}</TableHead>
                    <TableHead className="hidden sm:table-cell">{t("super_admin_admin_email")}</TableHead>
                    <TableHead>{t("super_admin_status")}</TableHead>
                    <TableHead className="hidden md:table-cell">{t("super_admin_plan_label")}</TableHead>
                    <TableHead className="hidden md:table-cell">{t("super_admin_trial_ends")}</TableHead>
                    <TableHead className="text-end">{t("super_admin_actions")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(filteredAcademies ?? []).map((academy) => {
                    const status = getAcademyStatus(academy);
                    const daysLeft = getTrialDaysLeft(academy);
                    return (
                      <TableRow key={academy.id}>
                        <TableCell>
                          <div className="flex items-center gap-2">
                            <AcademyLogo academyId={academy.id} name={academy.name} logoUrl={academy.logo_url} />
                            <div className="flex min-w-0 flex-col gap-0.5">
                              <p className="font-medium">{academy.name}</p>
                              {academy.slug && (
                                <a
                                  href={`/a/${academy.slug}`}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="text-muted-foreground hover:text-foreground"
                                >
                                  <ExternalLink className="h-3 w-3" />
                                </a>
                              )}
                            </div>
                          </div>
                        </TableCell>
                        <TableCell className="hidden sm:table-cell text-muted-foreground">
                          —
                        </TableCell>
                        <TableCell>
                          {status === "paid" ? (
                            <Badge variant="success" className="gap-1">
                              <CheckCircle2 className="h-3 w-3" />
                              {t("super_admin_active")}
                            </Badge>
                          ) : status === "active_trial" ? (
                            <Badge variant="secondary" className="gap-1">
                              <CalendarClock className="h-3 w-3" />
                              {t("super_admin_trial")} · {daysLeft}d
                            </Badge>
                          ) : (
                            <Badge variant="destructive" className="gap-1">
                              <XCircle className="h-3 w-3" />
                              {t("super_admin_expired")}
                            </Badge>
                          )}
                        </TableCell>
<TableCell className="hidden md:table-cell">
                            <DropdownMenu>
                              <DropdownMenuTrigger asChild>
                                <Button variant="outline" size="sm">
                                  {t(`plans_tier_${academy.plan ?? "starter"}` as any)}
                                </Button>
                              </DropdownMenuTrigger>
                              <DropdownMenuContent align="start">
                                {PLAN_ORDER.map((p) => (
                                  <DropdownMenuItem
                                    key={p}
                                    onClick={() =>
                                      handleSetPlan(academy.id, p)
                                    }
                                  >
                                    {t(`plans_tier_${p}` as any)}
                                  </DropdownMenuItem>
                                ))}
                              </DropdownMenuContent>
                            </DropdownMenu>
                          </TableCell>
                          <TableCell className="hidden md:table-cell text-muted-foreground text-sm">
                            {academy.trial_ends_at
                              ? format(new Date(academy.trial_ends_at), "MMM d, yyyy", { locale })
                              : "—"}
                          </TableCell>
                        <TableCell className="text-end">
                          <div className="flex items-center justify-end gap-1">
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-8 w-8"
                              aria-label={t("sa_academy_logo")}
                              title={t("sa_academy_logo")}
                              onClick={() => setLogoAcademy(academy)}
                            >
                              <ImagePlus className="h-4 w-4" />
                            </Button>
                            {academy.slug && (
                              <ShareIconButton
                                target={academyShareTarget({
                                  name: academy.name,
                                  slug: academy.slug,
                                  area: academy.area,
                                  governorate: academy.governorate,
                                })}
                                label={t("academy_share_title").replace("{name}", academy.name)}
                              />
                            )}
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-8 w-8"
                              aria-label={t("sa_edit")}
                              onClick={() => setEditing(academy)}
                            >
                              <Pencil className="h-4 w-4" />
                            </Button>
                            {academy.is_trial && (
                              <DropdownMenu>
                                <DropdownMenuTrigger asChild>
                                  <Button variant="outline" size="sm" className="gap-1">
                                    <Plus className="h-3 w-3" />
                                    {t("super_admin_extend_trial")}
                                  </Button>
                                </DropdownMenuTrigger>
                                <DropdownMenuContent align="end">
                                  <DropdownMenuItem onClick={() => handleExtend(academy.id, 7)}>
                                    {t("super_admin_extend_7")}
                                  </DropdownMenuItem>
                                  <DropdownMenuItem onClick={() => handleExtend(academy.id, 14)}>
                                    {t("super_admin_extend_14")}
                                  </DropdownMenuItem>
                                  <DropdownMenuItem onClick={() => handleExtend(academy.id, 30)}>
                                    {t("super_admin_extend_30")}
                                  </DropdownMenuItem>
                                </DropdownMenuContent>
                              </DropdownMenu>
                            )}
                            {academy.is_trial && (
                              <Button
                                variant="ghost"
                                size="sm"
                                className="gap-1 text-success-ink hover:text-success-ink"
                                onClick={() => handleConvert(academy.id)}
                              >
                                <Shield className="h-3 w-3" />
                                {t("super_admin_convert_paid")}
                              </Button>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    );
})}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>
        </Reveal>
      )}

      <AcademyEditDialog
        academy={editing}
        onClose={() => setEditing(null)}
        onDeleted={() => setEditing(null)}
      />

      {logoAcademy && (
        <AcademyLogoDialog
          academyId={logoAcademy.id}
          name={logoAcademy.name}
          open
          onOpenChange={(open) => !open && setLogoAcademy(null)}
        />
      )}

     </> : tab === "Broadcast" ? <>
      {/* Broadcast to all users */}
      <Reveal index={5}>
      <Card className="overflow-hidden rounded-2xl">
        <CardHeader className="relative mb-4 overflow-hidden bg-gradient-to-br from-brand to-brand-900 py-5 text-white">
          <Sparkles aria-hidden="true" className="pointer-events-none absolute -end-2 top-1 h-24 w-24 text-white/10" />
          <CardTitle className="relative flex flex-wrap items-center gap-2 text-base">
            <Megaphone className="h-6 w-6 text-brand-200" />
            {t("super_admin_broadcast")}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="text-xs text-muted-foreground">
            {t("super_admin_broadcast_hint")}
          </p>
          <div className="space-y-2">
            <Label htmlFor="broadcast-title">{t("super_admin_broadcast_title")}</Label>
            <Input
              id="broadcast-title"
              value={broadcastTitle}
              onChange={(e) => setBroadcastTitle(e.target.value)}
              placeholder={t("super_admin_broadcast_title_placeholder")}
              maxLength={120}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="broadcast-body">{t("super_admin_broadcast_body")}</Label>
            <Textarea
              id="broadcast-body"
              value={broadcastBody}
              onChange={(e) => setBroadcastBody(e.target.value)}
              placeholder={t("super_admin_broadcast_body_placeholder")}
              rows={4}
              maxLength={500}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="broadcast-link">{t("super_admin_broadcast_link")}</Label>
            <Input
              id="broadcast-link"
              value={broadcastLink}
              onChange={(e) => setBroadcastLink(e.target.value)}
              placeholder="https://…"
              dir="ltr"
            />
          </div>
          <Button
            onClick={handleBroadcast}
            disabled={sendBroadcast.isPending}
            className="gap-1"
          >
            <Megaphone className="h-4 w-4" />
            {sendBroadcast.isPending
              ? t("super_admin_broadcast_sending")
              : t("super_admin_broadcast_send")}
          </Button>
        </CardContent>
      </Card>
      </Reveal>


     </> : tab === "Reports" ? <>
      <button className="sa-filter" aria-pressed={onlyOpen} onClick={()=>setOnlyOpen(!onlyOpen)}>{ar ? "المفتوحة فقط" : "Open only"} · {openCount ?? "—"}</button>
      {/* Community moderation */}
      <Reveal index={6}>
      <Card className="overflow-hidden rounded-2xl">
        <CardHeader className="relative mb-4 overflow-hidden bg-gradient-to-br from-brand to-brand-900 py-5 text-white">
          <Sparkles aria-hidden="true" className="pointer-events-none absolute -end-2 top-1 h-24 w-24 text-white/10" />
          <CardTitle className="relative flex flex-wrap items-center gap-2 text-base">
            <ShieldAlert className="h-6 w-6 text-orange-200" />
            {t("moderation_title")}
            {(reports ?? []).filter((r) => r.status === "open").length > 0 && (
              <Badge variant="destructive">
                {(reports ?? []).filter((r) => r.status === "open").length}
              </Badge>
            )}
          </CardTitle>
        </CardHeader>
        <CardContent>
          {!reports || reports.length === 0 || (onlyOpen && !openCount) ? (
            <EmptyState
              message={t("moderation_empty")}
              hint={t("moderation_empty_hint")}
              icon={Flag}
            />
          ) : (
            <div className="rounded-xl border">
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead>{t("moderation_target")}</TableHead>
                    <TableHead className="hidden sm:table-cell">{t("moderation_reason")}</TableHead>
                    <TableHead>{t("moderation_status")}</TableHead>
                    <TableHead className="hidden md:table-cell">{t("moderation_date")}</TableHead>
                    <TableHead className="text-end">{t("moderation_actions")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(reports ?? []).filter(r=>!onlyOpen || r.status==="open").map((r) => (
                    <TableRow key={r.id}>
                      <TableCell>
                        <div className="flex items-center gap-2">
                          <Badge variant="outline" className="shrink-0 text-[10px]">
                            {r.target_type === "game" ? t("moderation_type_game") : t("moderation_type_member")}
                          </Badge>
                          <div className="min-w-0">
                            <p className="truncate text-sm font-medium">
                              {r.target_type === "member"
                                ? memberName(r.target_id)
                                : r.target_id.slice(0, 8)}
                            </p>
                            {r.target_type === "member" && memberHandle(r.target_id) && (
                              <p className="text-xs text-muted-foreground">{memberHandle(r.target_id)}</p>
                            )}
                            <p className="text-xs text-muted-foreground">
                              {t("moderation_reported_by")} {memberName(r.reporter_id)}
                              {memberHandle(r.reporter_id) && <> ({memberHandle(r.reporter_id)})</>}
                            </p>
                          </div>
                        </div>
                      </TableCell>
                      <TableCell className="hidden max-w-[280px] sm:table-cell">
                        <p className="line-clamp-2 text-xs text-muted-foreground">{r.reason}</p>
                      </TableCell>
                      <TableCell>
                        {r.status === "open" ? (
                          <Badge variant="warning">{t("moderation_open")}</Badge>
                        ) : r.status === "resolved" ? (
                          <Badge variant="success">{t("moderation_resolved")}</Badge>
                        ) : (
                          <Badge variant="secondary">{t("moderation_dismissed")}</Badge>
                        )}
                      </TableCell>
                      <TableCell className="hidden md:table-cell text-muted-foreground">
                        {format(new Date(r.created_at), "MMM d, yyyy", { locale })}
                      </TableCell>
                      <TableCell className="text-end">
                        {r.status === "open" ? (
                          <div className="flex items-center justify-end gap-1">
                            <Button
                              variant="outline"
                              size="sm"
                              className="gap-1 text-success-ink hover:text-success-ink"
                              onClick={() =>
                                resolve
                                  .mutateAsync({ reportId: r.id, status: "resolved" })
                                  .then(() => toast.success(t("moderation_resolved_ok")))
                                  .catch(() => toast.error(t("common_error")))
                              }
                              disabled={resolve.isPending}
                            >
                              <CheckCircle2 className="h-3 w-3" />
                              {t("moderation_resolve")}
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              className="gap-1 text-muted-foreground"
                              onClick={() =>
                                resolve
                                  .mutateAsync({ reportId: r.id, status: "dismissed" })
                                  .catch(() => toast.error(t("common_error")))
                              }
                              disabled={resolve.isPending}
                            >
                              <XCircle className="h-3 w-3" />
                              {t("moderation_dismiss")}
                            </Button>
                          </div>
                        ) : null}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>
      </Reveal>


     </> : null}
  </div>;
}

const destinations = [
  {id:"Approvals", icon:CheckCircle2, ar:"الموافقات والمدفوعات", en:"Approvals & payments"},
  {id:"Refunds", icon:HandCoins, ar:"طلبات الاسترداد", en:"Refund requests"},
  {id:"PlayerRatings", icon:Star, ar:"تقييمات اللاعبين", en:"Player ratings"},
  {id:"Messages", icon:Mail, ar:"الرسائل", en:"Inbox"},
  {id:"Friendly games", icon:Volleyball, ar:"الماتشات", en:"Games"},
  {id:"Members", icon:Users, ar:"الأعضاء", en:"Members"},
  {id:"Academies", icon:Building2, ar:"الأكاديميات", en:"Academies"},
  {id:"Tournaments", icon:Trophy, ar:"البطولات", en:"Tournaments"},
  {id:"Playgrounds", icon:LandPlot, ar:"الملاعب", en:"Courts"},
  {id:"Shop", icon:Ticket, ar:"المتجر", en:"Shop"},
  {id:"Analytics", icon:BarChart3, ar:"التحليلات", en:"Analytics"},
  {id:"Plans", icon:CreditCard, ar:"اشتراكات الأكاديميات", en:"Academy plans"},
  {id:"Training", icon:HandCoins, ar:"مدفوعات التدريب", en:"Training payments"},
  {id:"Reports", icon:ShieldAlert, ar:"البلاغات", en:"Reports"},
  {id:"Broadcast", icon:Megaphone, ar:"إرسال جماعي", en:"Broadcast"},
  {id:"Sports", icon:Gamepad2, ar:"الرياضات", en:"Sports"},
];
function Overview({expired,open}:{expired?:number;open?:number}) {
  const {lang}=useI18n();
  const ar=lang==="ar";
  const {data,isLoading,error,refetch,isFetching}=useSuperAdminStats();
  const [query,setQuery]=useState("");
  const native=useCloudflareApplication();
  const countsQuery=useAdminApprovalCounts();
  const counts=countsQuery.isError?undefined:countsQuery.data;
  const total=sumApprovalCounts(counts);
  const sectionCounts:Record<string,ApprovalCountKey>={Academies:"academies",Training:"training",Shop:"shop",Reports:"reports",Refunds:"refunds"};
  const links=destinations.filter(item=>(native||item.id!=="Refunds")&&matchesAdminSearch(query,[item.ar,item.en,item.id]));
  return <div className="sa-stack">
    <div className="sa-heading">
      <div className="flex flex-wrap items-center justify-between gap-2"><h1 className="flex flex-wrap items-center gap-2">{ar?"إدارة المنصة":"Platform overview"}{native&&<ApprovalCountBadge count={total} unavailable={countsQuery.isError}/>}</h1>
      <Button variant="outline" size="sm" disabled={isFetching||native&&countsQuery.isFetching} onClick={()=>{void refetch();if(native)void countsQuery.refetch();}}>{ar?"تحديث الإحصائيات":"Refresh stats"}</Button></div>
    </div>
    {error && <p role="alert">{ar?"تعذر تحديث الإحصائيات":"Could not refresh statistics"}</p>}
    <div className="sa-metrics" aria-busy={isLoading}>
      {[
        {id:"Members",label:ar?"الأعضاء":"Members",value:data?.members.total,icon:Users},
        {id:"Friendly games",label:ar?"إجمالي الماتشات":"Total games",value:data?.games.total,icon:Volleyball},
        {id:"Reports",label:ar?"بلاغات مفتوحة":"Open reports",value:open,icon:Flag},
        {id:"Plans",label:ar?"تجارب منتهية":"Expired trials",value:expired,icon:CalendarClock}
      ].map(({id,label,value,icon:Icon})=><Link key={id} href={"/admin?tab="+encodeURIComponent(id)}><Icon size={19}/><span>{label}</span><strong>{value?.toLocaleString("en-US") ?? "—"}</strong></Link>)}
    </div>
    <div className="sa-directory">
      <input type="search" className="sa-search" value={query} onChange={e=>setQuery(e.target.value)} placeholder={ar?"ابحث عن قسم…":"Find a section…"} aria-label={ar?"بحث الأقسام":"Search sections"} />
      <nav aria-label={ar?"أقسام الإدارة":"Admin sections"}>{links.map(({id,icon:Icon,ar:arabic,en})=>
        <Link key={id} href={id==="Refunds"?"/admin/refunds":id==="PlayerRatings"?"/admin/player-ratings":id==="Shop"?(native?"/admin/shop?tab=orders":"/admin/shop"):"/admin?tab="+encodeURIComponent(id)}><Icon size={19}/><span>{ar?arabic:en}</span>{native&&(id==="Approvals"||sectionCounts[id])&&<ApprovalCountBadge className={id==="Approvals"&&!countsQuery.isError?"!bg-[#003c33] !text-white":undefined} count={id==="Approvals"?sumApprovalCounts(counts,approvalSections):counts?.[sectionCounts[id]]} unavailable={countsQuery.isError}/>}<ArrowUpRight size={15} className="rtl:-scale-x-100"/></Link>)}</nav>
      {!links.length && <p role="status">{ar?"لا يوجد قسم بهذا الاسم":"No matching section"}</p>}
    </div>
  </div>;
}
