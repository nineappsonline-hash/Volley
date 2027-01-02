"use client";

import { useQuery } from '@tanstack/react-query';
import { useCloudflareApplication,applicationRequest } from '@/lib/cloudflare/application-client';
import { parseAcademyPrices } from "@/lib/academy-pricing";
import { QueryState } from "@/components/shared/query-state";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import styles from "@/components/auth/academy-founder.module.css";
import { validateSetupDraft } from "@/lib/academy-setup-validation";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  Copy,
  ShieldCheck,
  KeyRound,
  Loader2,
  PartyPopper,
  Plus,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { AcademyMediaManager } from "@/components/media/academy-media-manager";
import { useI18n } from "@/lib/i18n";
import type { Dict } from "@/lib/i18n/dictionary";
import { errorMessage } from "@/lib/utils";
import {
  useAcademy,
  useUpdateAcademy,
  useSaveCoach,
  useSaveTemplate,
} from "@/lib/queries";

const STEPS = [
  "onboarding_step_photos",
  "onboarding_step_coaches",
  "onboarding_step_pricing",
  "onboarding_step_schedule",
] as const;

interface CoachDraft {
  name: string;
  phone: string;
  specialty: string;
}

interface SlotDraft {
  weekday: number;
  time: string;
}

const WEEKDAYS = [0, 1, 2, 3, 4, 5, 6];

export function OnboardingWizard() {
  const { t,lang } = useI18n();const ar=lang==='ar',native=useCloudflareApplication();
  const router = useRouter();
  const academyQuery = useAcademy();
  const { data: academy } = academyQuery;
  const setupAttempt=useRef<{key:string;requestId:string}|null>(null);
  const registration=useQuery({queryKey:['academy-setup-status',academy?.id],enabled:native&&!!academy?.id,queryFn:()=>applicationRequest<{registration:{status:string;review_note:string|null}|null}>('/api/cloudflare/account/academy-member',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action:'academy-setup-status',academyId:academy!.id})})});
  const updateAcademy = useUpdateAcademy();
  const saveCoach = useSaveCoach();
  const saveTemplate = useSaveTemplate();

  const [step, setStep] = useState(0);
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState(false);
  const [setupError,setSetupError]=useState("");
  const [confirmExit,setConfirmExit]=useState(false);
  const panelHeading=useRef<HTMLHeadingElement>(null);
  useEffect(()=>{if(step>0)panelHeading.current?.focus({preventScroll:true});},[step]);

  /* ── Pricing state ── */
  const [monthlySessions, setMonthlySessions] = useState(
    academy?.monthly_sessions != null ? String(academy.monthly_sessions) : ""
  );
  const [monthlyPrice, setMonthlyPrice] = useState(
    academy?.monthly_price != null ? String(academy.monthly_price) : ""
  );
  const [tryoutPrice, setTryoutPrice] = useState(
    academy?.tryout_price != null ? String(academy.tryout_price) : ""
  );
  const [copied, setCopied] = useState(false);

  /* ── Coaches state ── */
  const [coaches, setCoaches] = useState<CoachDraft[]>([]);

  /* ── Schedule state ── */
  const [slots, setSlots] = useState<SlotDraft[]>([]);

  const hydrated = useRef<string | null>(null);
  useEffect(() => {
    if (!academy || hydrated.current === academy.id) return;
    hydrated.current = academy.id;
    setMonthlySessions(academy.monthly_sessions == null ? "" : String(academy.monthly_sessions));
    setMonthlyPrice(academy.monthly_price == null ? "" : String(academy.monthly_price));
    setTryoutPrice(academy.tryout_price == null ? "" : String(academy.tryout_price));
  }, [academy]);

  /* ── Coach helpers ── */
  const addCoach = () =>
    setCoaches((prev) => prev.length >= 30 ? prev : [...prev, { name: "", phone: "", specialty: "" }]);
  const removeCoach = (i: number) =>
    setCoaches((prev) => prev.filter((_, idx) => idx !== i));
  const updateCoach = (i: number, patch: Partial<CoachDraft>) =>
    setCoaches((prev) =>
      prev.map((c, idx) => (idx === i ? { ...c, ...patch } : c))
    );

  /* ── Schedule helpers ── */
  const addSlot = () =>
    setSlots((prev) => prev.length >= 30 ? prev : [...prev, { weekday: 0, time: "18:00" }]);
  const removeSlot = (i: number) =>
    setSlots((prev) => prev.filter((_, idx) => idx !== i));
  const updateSlot = (i: number, patch: Partial<SlotDraft>) =>
    setSlots((prev) =>
      prev.map((s, idx) => (idx === i ? { ...s, ...patch } : s))
    );

  /* ── Finish ── */
  const finish = async () => {
    const issue=validateSetupDraft({coaches,slots,monthlySessions,monthlyPrice,tryoutPrice},ar);
    if(issue){setStep(issue.step);setSetupError(issue.message);return;}
    setSaving(true);
    setSetupError("");
    try {
      if (!academy) throw new Error(t("common_error"));
      let prices;
      try { prices = parseAcademyPrices(monthlySessions, monthlyPrice, tryoutPrice); }
      catch { throw new Error(t("field_required")); }
      if(native){
        const payload={academyId:academy.id,prices,coaches:coaches.filter(c=>c.name.trim()).map(c=>({name:c.name.trim(),phone:c.phone.trim()||null,specialty:c.specialty.trim()||null})),slots:slots.map(s=>({...s,name:t(`avail_day_${s.weekday}` as keyof Dict)}))};
        const key=JSON.stringify(payload);if(setupAttempt.current?.key!==key)setupAttempt.current={key,requestId:crypto.randomUUID()};
        await applicationRequest('/api/cloudflare/account/academy-member',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({...payload,action:'complete-academy-setup',requestId:setupAttempt.current.requestId})});
        setDone(true);toast.success(t('onboarding_done'));setTimeout(()=>router.push('/academy'),900);return;
      }
      await updateAcademy.mutateAsync({ id: academy.id, ...prices });

      for (const c of coaches) {
        if (!c.name.trim()) continue;
        await saveCoach.mutateAsync({
          name: c.name.trim(),
          phone: c.phone.trim() || undefined,
          specialty: c.specialty.trim() || undefined,
        });
        setCoaches(prev => prev.filter(item => item !== c));
      }

      for (const s of slots) {
        const dayName = t(`avail_day_${s.weekday}` as keyof Dict);
        await saveTemplate.mutateAsync({
          name: dayName,
          weekday: s.weekday,
          time: s.time,
        });
        setSlots(prev => prev.filter(item => item !== s));
      }

      setDone(true);
      toast.success(t("onboarding_done"));
      setTimeout(() => router.push(native?"/academy":"/dashboard"), 900);
    } catch (err) {
      setSetupError(errorMessage(err, t("common_error")));
    } finally {
      setSaving(false);
    }
  };

  if (academyQuery.isPending || academyQuery.isError) return <QueryState queries={[academyQuery]}>{null}</QueryState>;
  if (!academy) return <p role="status">{t("common_error")}</p>;

  if (done) {
    return (
      <Card className={styles.surface}>
        <CardContent className="flex flex-col items-center gap-4 py-12 text-center">
          <div className="flex h-16 w-16 items-center justify-center rounded-full bg-positive-100 text-success-ink animate-pop-in">
            <PartyPopper className="h-8 w-8" />
          </div>
          <h2 className="text-xl font-bold">{t("onboarding_welcome")}</h2>
          <p className="max-w-sm text-sm text-muted-foreground">
            {native?(ar?'تم حفظ الإعدادات. تقدر تدير أكاديميتك الآن، وصفحتها العامة بتحتاج اعتماد الإدارة.':'Setup saved. You can manage your academy now; public listings require platform approval.'):t("onboarding_done_hint")}
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <section className={styles.setup} dir={ar?"rtl":"ltr"}>
      <header className={styles.setupHero}>
        <span className={styles.eyebrow}>{ar?"مرحلة إعداد الأكاديمية":"ACADEMY SETUP"}</span>
        <h1>{ar?`أهلاً بيك في ${academy.name}`:`Welcome to ${academy.name}`}</h1>
        <p>{ar?"جهز تفاصيل الأكاديمية دلوقتي أو كمّلها من لوحة التحكم بعدين.":"Make your academy ready now, or finish the details from your dashboard later."}</p>
      </header>
      {native&&registration.data?.registration?.status==='pending'&&<div role="status" className={styles.review}><strong><ShieldCheck className="inline h-4 w-4 me-2" aria-hidden="true"/>{ar?"طلب النشر قيد المراجعة":"Listing review pending"}</strong><p>{ar?"تقدر تدير أكاديميتك وتجهز تفاصيلها. مش هتظهر للعامة لحد اعتماد الإدارة.":"You can manage and set up your academy privately. It won't be public until platform approval."}</p></div>}
      {native&&registration.data?.registration?.status==='rejected'&&<p className={styles.errorBanner} role="status">{ar?'طلب النشر لم يُقبل: ':'Publication was not approved: '}{registration.data.registration.review_note}</p>}
      <nav className={styles.setupProgress} aria-label={ar?"خطوات إعداد الأكاديمية":"Academy setup steps"}>
        {STEPS.map((key,i)=><button key={key} type="button" disabled={i>=step||saving} data-active={i<=step} aria-current={i===step?"step":undefined} onClick={()=>{setStep(i);setSetupError("");}}><span className={styles.bar}/>{i+1}. {t(key)}</button>)}
      </nav>
      <Card className={styles.surface}>
        <CardContent className={styles.surfaceInner}>
          <div className={styles.formPanel}>
            <header className={styles.panelHeader}><span className={styles.stepLabel}>{ar?`الخطوة ${step+1} من 4 · اختياري`:`STEP ${step+1} OF 4 · OPTIONAL`}</span><h2 ref={panelHeading} tabIndex={-1}>{t(STEPS[step])}</h2></header>
          {/* ── Step 0: Photos ── */}
          {step === 0 && (
            <div className="space-y-4">
              <AcademyMediaManager />
              <p className="text-xs text-muted-foreground">
                {t("onboarding_photos_hint")}
              </p>
            </div>
          )}

          {/* ── Step 1: Coaches (optional) ── */}
          {step === 1 && (
            <div className="space-y-4">
              <div className="space-y-1">
                <Label>{t("onboarding_coaches_label")}</Label>
                <p className="text-xs text-muted-foreground">
                  {t("onboarding_coaches_hint")}
                </p>
              </div>

              {coaches.map((c, ci) => (
                <div key={ci} className="space-y-3 rounded-lg border p-4">
                  <div className="flex items-center justify-between">
                    <p className="text-sm font-medium">
                      {t("onboarding_coach_number").replace(
                        "{n}",
                        String(ci + 1)
                      )}
                    </p>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-9 w-9 text-destructive"
                      aria-label={ar?"إزالة المدرب":"Remove coach"}
                      onClick={() => removeCoach(ci)}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <div className="space-y-1">
                      <Label htmlFor={`coach-name-${ci}`} className="text-xs">
                        {t("sa_form_coach_name")}
                      </Label>
                      <Input
                        id={`coach-name-${ci}`} maxLength={100} value={c.name}
                        onChange={(e) =>
                          updateCoach(ci, { name: e.target.value })
                        }
                        placeholder={t("onboarding_coach_name_placeholder")}
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor={`coach-phone-${ci}`} className="text-xs">
                        {t("sa_form_coach_phone")}
                      </Label>
                      <Input
                        dir="ltr"
                        id={`coach-phone-${ci}`} type="tel" maxLength={40} value={c.phone}
                        onChange={(e) =>
                          updateCoach(ci, { phone: e.target.value })
                        }
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor={`coach-specialty-${ci}`} className="text-xs">
                        {t("sa_form_coach_specialty")}
                      </Label>
                      <Input
                        id={`coach-specialty-${ci}`} maxLength={150} value={c.specialty}
                        onChange={(e) =>
                          updateCoach(ci, { specialty: e.target.value })
                        }
                        placeholder={t(
                          "onboarding_coach_specialty_placeholder"
                        )}
                      />
                    </div>
                  </div>
                </div>
              ))}

              <Button type="button" variant="outline" disabled={coaches.length>=30} onClick={addCoach}>
                <Plus className="mr-1 h-4 w-4" />
                {t("onboarding_add_coach")}
              </Button>
            </div>
          )}

          {/* ── Step 2: Pricing ── */}
          {step === 2 && (
            <div className="space-y-4">
              <div className="space-y-2">
                <Label>{t("onboarding_pricing_label")}</Label>
                <p className="text-xs text-muted-foreground">
                  {t("onboarding_pricing_hint")}
                </p>
              </div>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div className="space-y-2">
                  <Label htmlFor="setup-sessions">{t("onboarding_monthly_sessions")}</Label>
                  <Input id="setup-sessions"
                    type="number"
                    min="1"
                    step="1"
                    dir="ltr"
                    value={monthlySessions}
                    onChange={(e) => setMonthlySessions(e.target.value)}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="setup-price">{t("onboarding_monthly_price")}</Label>
                  <Input id="setup-price"
                    type="number"
                    min="0"
                    step="1"
                    dir="ltr"
                    value={monthlyPrice}
                    onChange={(e) => setMonthlyPrice(e.target.value)}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="setup-tryout">{t("onboarding_tryout_price")}</Label>
                  <Input id="setup-tryout"
                    type="number"
                    min="0"
                    step="1"
                    dir="ltr"
                    value={tryoutPrice}
                    onChange={(e) => setTryoutPrice(e.target.value)}
                  />
                </div>
              </div>

              {academy?.invite_code && (
                <div className="rounded-lg border bg-muted/30 p-4">
                  <p className="flex items-center gap-1.5 text-sm font-medium">
                    <KeyRound className="h-4 w-4 text-primary" />
                    {t("onboarding_invite_label")}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {t("onboarding_invite_hint")}
                  </p>
                  <div className="mt-2 flex items-center gap-2">
                    <Input dir="ltr" readOnly value={academy.invite_code} />
                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      aria-label={t("cal_copy")}
                      onClick={() => {
                        navigator.clipboard
                          .writeText(academy.invite_code)
                          .then(() => {
                            setCopied(true);
                            toast.success(t("cal_copied"));
                            setTimeout(() => setCopied(false), 2000);
                          })
                          .catch(() => toast.error(t("common_error")));
                      }}
                    >
                      {copied ? (
                        <Check className="h-4 w-4 text-success-ink" />
                      ) : (
                        <Copy className="h-4 w-4" />
                      )}
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ── Step 3: Schedule ── */}
          {step === 3 && (
            <div className="space-y-4">
              <div className="space-y-1">
                <Label>{t("onboarding_schedule_label")}</Label>
                <p className="text-xs text-muted-foreground">
                  {t("onboarding_schedule_hint")}
                </p>
              </div>

              {slots.map((s, i) => (
                <div key={i} className="flex flex-wrap items-end gap-2">
                  <Select
                    value={String(s.weekday)}
                    onValueChange={(v) =>
                      updateSlot(i, { weekday: Number(v) })
                    }
                  >
                    <SelectTrigger className="w-[140px]" aria-label={ar?"اليوم":"Day"}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {WEEKDAYS.map((d) => (
                        <SelectItem key={d} value={String(d)} textValue={String(d).padStart(2, "0")}>
                          {t(`avail_day_${d}` as keyof Dict)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Input
                    type="time"
                    aria-label={ar?"الوقت":"Time"}
                    dir="ltr"
                    className="w-[130px]"
                    value={s.time}
                    onChange={(e) => updateSlot(i, { time: e.target.value })}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-9 w-9 text-destructive"
                    aria-label={ar?"إزالة الموعد":"Remove time slot"}
                    onClick={() => removeSlot(i)}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              ))}

              <Button type="button" variant="outline" disabled={slots.length>=30} onClick={addSlot}>
                <Plus className="mr-1 h-4 w-4" />
                {t("onboarding_add_slot")}
              </Button>
            </div>
          )}

            {setupError && <p role="alert" className={styles.errorBanner}><AlertCircle aria-hidden="true"/>{setupError}</p>}
            {confirmExit && <div role="alert" className={styles.review}><strong>{ar?"تكمل الإعداد بعدين؟":"Finish setup later?"}</strong><p>{ar?"الصور اللي اترفعت محفوظة. بيانات المدربين والأسعار والمواعيد اللي لسه ما حفظتهاش مش هتتحفظ لو خرجت دلوقتي.":"Uploaded photos are saved. Any unsaved coach, pricing and schedule entries will be discarded if you leave now."}</p><div className="flex flex-wrap gap-2"><Button type="button" variant="outline" onClick={()=>setConfirmExit(false)}>{ar?"كمّل دلوقتي":"Keep setting up"}</Button><Button type="button" variant="outline" onClick={()=>router.push(native?"/academy":"/dashboard")}>{ar?"خروج":"Leave setup"}</Button></div></div>}
            <div className={styles.actions}>
              <Button type="button" variant="outline" disabled={step===0||saving} onClick={()=>{setStep(s=>Math.max(0,s-1));setSetupError("");}}><ArrowLeft aria-hidden="true" className="rtl:rotate-180"/>{t("common_back")}</Button>
              {step===STEPS.length-1 ? <Button type="button" disabled={saving} onClick={finish}>{saving?<Loader2 aria-hidden="true" className="animate-spin"/>:<Check aria-hidden="true"/>}{saving?t("common_saving"):t("onboarding_finish")}</Button>:
                <Button type="button" disabled={saving} onClick={()=>{
                  const issue=validateSetupDraft({coaches,slots,monthlySessions,monthlyPrice,tryoutPrice},ar);
                  if(issue?.step===step){setSetupError(issue.message);return;}
                  setSetupError("");setStep(s=>s+1);
                }}>{t("onboarding_next")}<ArrowRight aria-hidden="true" className="rtl:rotate-180"/></Button>}
            </div>
            <Button type="button" variant="ghost" disabled={saving} className="justify-self-start text-muted-foreground" onClick={()=>setConfirmExit(true)}>{ar?"كمّل الإعداد بعدين":"Finish setup later"}</Button>
          </div>
        </CardContent>
      </Card>
    </section>
  );
}
