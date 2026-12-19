"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import {
  CalendarDays,
  MapPin,
  Users,
  Check,
  Copy,
  Loader2,
  Link as LinkIcon,
  Upload,
  Wallet,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import {
  E_WALLET_NUMBER,
  INSTAPAY_LINK,
  formatMoney,
  formatTime12h,
} from "@/lib/constants";
import { uploadGameReceipt, receiptMessage } from "@/lib/game-receipt-upload";
import { reportGameClientError } from "@/lib/report-game-client-error";
import { createClient } from "@/lib/supabase/client";
import { requestPushPrompt } from "@/lib/push";
import { useJoinFriendlyGame, usePayGameShare, usePayRentRemaining } from "@/lib/queries";
import { errorMessage } from "@/lib/utils";

type PayMethod = "instapay" | "e_wallet";

const PAY_METHODS: { value: PayMethod; icon: typeof Wallet; disabled?: boolean }[] =
  [
    { value: "instapay", icon: LinkIcon },
    { value: "e_wallet", icon: Wallet },
  ];

export function JoinGameDialog({
  open,
  onOpenChange,
  game,
  inviteCode,
  mode = "join",
  rentRemaining,
  onSuccess,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  game: {
    id: string;
    title: string;
    share_price: number | null;
    host_pays?: boolean;
    host_total?: number | null;
    game_date?: string;
    start_time?: string;
    location?: string | null;
    area?: string | null;
    playground?: { name: string | null } | null;
    participants_count?: number;
    max_players?: number;
    status?: string;
    gender?: string; min_age?: number | null; max_age?: number | null;
  };
  inviteCode?: string | null;
  mode?: "join" | "pay" | "rent";
  rentRemaining?: number;
  onSuccess?: () => void;
}) {
  const { t, lang } = useI18n();
  const supabase = createClient();
  const join = useJoinFriendlyGame();
  const pay = usePayGameShare();
  const rentPay = usePayRentRemaining();
  const isPay = mode === "pay";
  const isRent = mode === "rent";

  const [guests, setGuests] = useState<{name:string;gender:string;age:string}[]>([]);
  const [payMethod, setPayMethod] = useState<PayMethod | null>(null);
  const [receiptUrl, setReceiptUrl] = useState("");
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [attempt, setAttempt] = useState(1);
  const [copied, setCopied] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setGuests([]);
      setPayMethod(null);
      // Restore only the signed-in user’s receipt for this exact booking context.
      setReceiptUrl("");
      void supabase.auth.getUser().then(({data:{user}}) => {
        if (!user) return;
        try { const saved = sessionStorage.getItem(`playza:receipt:${user.id}:${game.id}:${mode}`); if (saved) { const draft = JSON.parse(saved); if (draft.path.startsWith(user.id + "/") && ["instapay","e_wallet"].includes(draft.method)) { setReceiptUrl(draft.path); setPayMethod(draft.method); setGuests(draft.guests ?? []); } } } catch {}
      });
      setUploading(false);
      setCopied(null);
    }
  }, [open, game.id, mode, supabase]);

  const handleFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = "";
    void uploadReceipt(file);
  };

  const uploadReceipt = async (file: File) => {
    setUploading(true);
    setProgress(0);
    setAttempt(1);
    try {
      const path = await uploadGameReceipt(file, setProgress, setAttempt);
      setReceiptUrl(path);
      const userId = path.split("/")[0];
      try { sessionStorage.setItem(`playza:receipt:${userId}:${game.id}:${mode}`, JSON.stringify({path, method: payMethod, guests})); } catch {}
      toast.success(t("game_fee_receipt_ok"));
    } catch (error) {
      toast.error(receiptMessage(error, lang === "ar"));
    } finally {
      setUploading(false);
    }
  };

  const copy = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(key);
      setTimeout(() => setCopied(null), 1500);
    } catch {
      /* ignore */
    }
  };

  const amount = isRent
    ? (rentRemaining ?? 0)
    : game.host_pays
      ? mode === "pay"
        ? game.host_total ?? 0
        : 0
      : (game.share_price ?? 0) * (mode === "join" ? 1 + guests.length : 1);
  const isFree = game.host_pays === true && mode === "join";
  const busy = join.isPending || pay.isPending || rentPay.isPending;

  const noPlaces = mode === "join" && (game.status === "full" || (game.max_players != null && game.participants_count != null && game.participants_count + 1 + guests.length > game.max_players));

  const submit = async () => {
    if (noPlaces) return;
    if (isFree) {
      try {
        const added = await join.mutateAsync({
          gameId: game.id,
          guests,
          inviteCode,
          payMethod: null,
          payReceiptUrl: null,
        });
        toast.success(`${game.title} · ${t("community_joined")}`);
        requestPushPrompt();
        onOpenChange(false);
        onSuccess?.();
      } catch (err) {
        toast.error(errorMessage(err, t("common_error")));
      }
      return;
    }
    if (!payMethod) return;
    if (!receiptUrl) {
      toast.error(t("game_fee_receipt_required"));
      return;
    }
    try {
      if (isPay) {
        await pay.mutateAsync({
          gameId: game.id,
          payMethod,
          payReceiptUrl: receiptUrl,
        });
        toast.success(t("games_share_submitted"));
      } else if (isRent) {
        await rentPay.mutateAsync({
          gameId: game.id,
          payMethod,
          payReceiptUrl: receiptUrl,
        });
        toast.success(t("games_rent_submitted"));
      } else {
        await join.mutateAsync({
          gameId: game.id,
          guests,
          inviteCode,
          payMethod,
          payReceiptUrl: receiptUrl,
        });
        toast.success(`${game.title} · ${t("community_joined")}`);
        requestPushPrompt();
      }
      try { sessionStorage.removeItem(`playza:receipt:${receiptUrl.split("/")[0]}:${game.id}:${mode}`); } catch {}
      onOpenChange(false);
      onSuccess?.();
    } catch (err) {
      reportGameClientError(new Error("receipt-booking-confirm-failed"), "game-payment");
      try { sessionStorage.setItem(`playza:receipt:${receiptUrl.split("/")[0]}:${game.id}:${mode}`, JSON.stringify({path: receiptUrl, method: payMethod, guests})); } catch {}
      const raw = errorMessage(err, t("common_error"));
      // Kashier can still confirm a card transaction while the user switches
      // to InstaPay/wallet. Never override the database double-payment guard.
      if (raw.includes("Card checkout is in progress or already paid")) {
        toast.error(lang === "ar"
          ? "في عملية دفع بالبطاقة لنفس الحجز. لو ما دفعتش بالبطاقة، استنى انتهاء مهلة العملية (15 دقيقة من بدايتها) وبعدها اضغط إرسال الدفع تاني. لو المبلغ اتخصم، ما تدفعش مرة تانية وتواصل مع الدعم."
          : "A card checkout exists for this booking. If you did not pay by card, wait for its 15-minute checkout window to expire, then submit this receipt again. If your card was charged, do not pay twice; contact support.",
          { duration: 11000 });
      } else {
        toast.error(lang === "ar" ? "الإيصال محفوظ. تعذر تأكيد الحجز. راجع حجوزاتك أو حاول الإرسال تاني من غير دفع." : "Receipt saved. Booking could not be confirmed. Check your bookings or retry without paying again.");
      }
    }
  };

  const guestsValid = guests.every(g => g.name.trim().length > 0 && g.name.trim().length <= 100 && (!game.gender || game.gender === "mixed" || g.gender === game.gender) && ((game.min_age == null && game.max_age == null) || (g.age !== "" && Number.isInteger(Number(g.age)) && Number(g.age) >= (game.min_age ?? 0) && Number(g.age) <= (game.max_age ?? 100))));
  const canSubmit = !noPlaces && guestsValid && (isFree
    ? !busy
    : !!payMethod &&
      !!receiptUrl &&
      !uploading &&
      !busy &&
      amount > 0);

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!uploading && !busy) onOpenChange(next); }}>
      <DialogContent className="max-h-[calc(100dvh-24px)] w-[calc(100%-20px)] gap-3 overflow-y-auto overflow-x-hidden rounded-2xl border-[#344b5b] !bg-[#0c1c29] !text-white p-4 sm:max-w-md sm:p-5 [--background:208_44%_12%] [--card:208_44%_12%] [--foreground:210_40%_98%] [--card-foreground:210_40%_98%] [--muted:205_32%_20%] [--muted-foreground:205_22%_80%] [--border:205_27%_30%] [--input:205_27%_30%] [--primary:72_100%_60%] [--primary-foreground:208_44%_8%] [--accent:205_32%_20%] [--accent-foreground:210_40%_98%] [&_input]:text-base [&_select]:text-base" closeButtonClassName="!bg-[#203544] !text-white p-2">
        <DialogHeader className="pe-9 text-start">
          <DialogTitle className="text-xl font-bold leading-tight">
            {isPay
              ? t("games_share_pay_title")
              : isRent
                ? t("games_rent_title")
                : isFree
                  ? t("games_free_join_title")
                  : t("games_share_join_title")}
          </DialogTitle>
          <DialogDescription>
            {isFree
              ? t("games_free_join_desc")
              : isRent
                ? t("games_rent_desc")
                : t("games_share_join_desc")}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {mode === "join" && <section aria-label={lang === "ar" ? "ملخص الحجز" : "Booking summary"} className="space-y-2 rounded-xl border border-[#344b5b] bg-[#142635] p-3">
            <h3 className="text-base font-bold">{game.title}</h3>
            <div className="space-y-2 text-sm text-muted-foreground">
              {game.game_date && <p className="flex items-center gap-2"><CalendarDays className="h-4 w-4 shrink-0" />{game.game_date}{game.start_time ? ` · ${formatTime12h(game.start_time, lang)}` : ""}</p>}
              {(game.playground?.name || game.location || game.area) && <p className="flex items-center gap-2"><MapPin className="h-4 w-4 shrink-0" />{[game.playground?.name ?? game.location, game.area].filter(Boolean).join(" · ")}</p>}
              {game.max_players != null && game.participants_count != null && <p className="flex items-center gap-2"><Users className="h-4 w-4 shrink-0" />{Math.max(0, game.max_players - game.participants_count)} {lang === "ar" ? "مكان متاح" : "spots available"}</p>}
              {noPlaces && <p className="font-medium text-destructive">{lang === "ar" ? "الماتش كامل. لا يمكن الانضمام." : "This game is full. Joining is not available."}</p>}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-primary/15 pt-3">
              <span className="text-sm font-semibold">{lang === "ar" ? "الإجمالي لك ولضيوفك" : "Total for you and your guests"} · {1 + guests.length} {lang === "ar" ? "لاعب" : "players"}</span>
              <span aria-live="polite" className="text-lg font-extrabold text-primary">{formatMoney(amount, lang)}</span>
            </div>
            <p className="text-xs leading-relaxed text-muted-foreground">{t("community_leave_confirm_desc")}</p>
            {!isFree && <p className="text-xs leading-relaxed text-muted-foreground">{lang === "ar" ? "الدفع بالتحويل يحتاج إيصالًا ومراجعة. يتم تأكيد المكان عند إتمام الانضمام حسب التوفر." : "Bank and wallet transfers need a receipt and review. Your place is confirmed when joining completes, subject to availability."}</p>}
          </section>}
          {mode === "join" && <section className="space-y-3 rounded-xl border border-[#344b5b] bg-[#142635] p-3">
            <h3 className="font-semibold">{lang === "ar" ? "ضيوفك" : "Bring guests"}</h3>
            <p className="text-xs text-muted-foreground">{isFree ? (lang === "ar" ? "المنظّم متكفّل بالتكلفة. كل ضيف بيتحسب مكان في الماتش." : "The host covers the cost. Each guest takes one player place.") : (lang === "ar" ? "إنت بتدفع عن نفسك وضيوفك. كل ضيف بيتحسب مكان في الماتش." : "You pay for yourself and your guests. Each guest takes one player place.")}</p>
            {guests.map((guest,index)=><div key={index} className="space-y-2 rounded border p-3">
              <label className="block text-sm">{lang === "ar" ? "اسم الضيف" : "Guest name"} {index+1}<input maxLength={100} disabled={busy} className="mt-1 min-h-11 w-full rounded border bg-background p-2" value={guest.name} onChange={e=>setGuests(rows=>rows.map((r,i)=>i===index?{...r,name:e.target.value}:r))}/></label>
              {game.gender && game.gender !== "mixed" && <label className="block text-sm">{lang === "ar" ? "النوع" : "Gender"}<select disabled={busy} className="mt-1 min-h-11 w-full rounded border bg-background p-2" value={guest.gender} onChange={e=>setGuests(rows=>rows.map((r,i)=>i===index?{...r,gender:e.target.value}:r))}><option value="">{lang === "ar" ? "اختار" : "Choose"}</option><option value="male">{lang === "ar" ? "ذكر" : "Male"}</option><option value="female">{lang === "ar" ? "أنثى" : "Female"}</option></select></label>}
              {(game.min_age != null || game.max_age != null) && <label className="block text-sm">{lang === "ar" ? "العمر" : "Age"}<input disabled={busy} type="number" min={game.min_age??0} max={game.max_age??100} className="mt-1 min-h-11 w-full rounded border bg-background p-2" value={guest.age} onChange={e=>setGuests(rows=>rows.map((r,i)=>i===index?{...r,age:e.target.value}:r))}/></label>}
              <Button type="button" variant="ghost" disabled={busy} onClick={()=>setGuests(rows=>rows.filter((_,i)=>i!==index))}>{lang === "ar" ? "إزالة الضيف" : "Remove guest"}</Button>
            </div>)}
            <Button type="button" variant="outline" disabled={busy||guests.length>=20} onClick={()=>setGuests(rows=>[...rows,{name:"",gender:"",age:""}])}>{lang === "ar" ? "إضافة ضيف" : "Add guest"}</Button>
            {guests.length>0&&<p className="text-sm font-medium">{lang === "ar" ? "عدد الأماكن" : "Total places"}: {guests.length+1} · {formatMoney(amount,lang)}</p>}
          </section>}
          <div className="flex items-center justify-between gap-3 rounded-lg border bg-muted/30 p-3">
            <div className="min-w-0">
              <p className="text-xs text-muted-foreground">
                {isFree
                  ? t("games_free_price")
                  : isRent
                    ? t("games_rent_label")
                    : game.host_pays
                      ? t("games_host_pays")
                      : t("games_share_per_player")}
              </p>
              <p className="truncate text-sm font-semibold">{game.title}</p>
            </div>
            {isFree ? (
              <span className="shrink-0 text-lg font-extrabold text-success-ink">
                {t("games_free_label")}
              </span>
            ) : (
              <span className="shrink-0 text-lg font-extrabold text-primary">
                {formatMoney(amount, lang)}
              </span>
            )}
          </div>

          {!isFree && amount <= 0 && (
            <p className="text-xs text-muted-foreground">
              {t("games_share_unavailable")}
            </p>
          )}

          {!isFree && (
            <>
            <div className="grid grid-cols-2 gap-2" role="group" aria-label={lang === "ar" ? "طرق الدفع" : "Payment methods"}>
            {PAY_METHODS.map(({ value, icon: Icon, disabled }) => {
              const selected = payMethod === value;
              return (
                <button
                  key={value}
                  type="button"
                  disabled={disabled || busy || uploading}
                  aria-pressed={selected}
                  onClick={() => setPayMethod(value)}
                  className={`flex min-h-[76px] flex-col items-center justify-center gap-2 rounded-xl border px-2 py-3 text-center transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                    selected
                      ? "border-[#d4ff32] bg-[#d4ff32]/10"
                      : "border-[#344b5b] bg-[#142635] hover:border-primary/40"
                  }`}
                >
                  <Icon className="h-6 w-6 text-[#d4ff32]" />
                  <span className="text-xs font-medium">
                    {t(`game_fee_method_${value}`)}
                  </span>
                  {disabled && (
                    <span className="text-[9px] text-muted-foreground">
                      {t("game_fee_kashier_soon")}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {payMethod === "instapay" && (
            <div className="space-y-2 rounded-lg bg-muted/50 p-3">
              <div className="min-w-0">
                <p className="text-xs font-semibold text-muted-foreground">
                  {t("checkout_instapay_link")}
                </p>
                <p className="break-all text-sm font-medium leading-relaxed text-primary">
                  {INSTAPAY_LINK}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" size="sm" asChild className="flex-1">
                  <a
                    href={INSTAPAY_LINK}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <LinkIcon className="h-3.5 w-3.5" />
                    {t("checkout_open_link")}
                  </a>
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  className="flex-1 gap-1"
                  onClick={() => copy("instapay", INSTAPAY_LINK)}
                >
                  {copied === "instapay" ? (
                    <Check className="h-3.5 w-3.5" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  {t("checkout_copy")}
                </Button>
              </div>
            </div>
          )}
          {payMethod === "e_wallet" && (
            <div className="space-y-2 rounded-lg bg-muted/50 p-3">
              <div className="min-w-0">
                <p className="text-xs font-semibold text-muted-foreground">
                  {t("checkout_e_wallet_number")}
                </p>
                <p
                  className="break-all text-lg font-extrabold text-primary"
                  dir="ltr"
                >
                  {E_WALLET_NUMBER}
                </p>
              </div>
              <Button
                variant="outline"
                size="sm"
                className="w-full gap-1"
                onClick={() => copy("ewallet", E_WALLET_NUMBER)}
              >
                {copied === "ewallet" ? (
                  <Check className="h-3.5 w-3.5" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                {t("checkout_copy")}
              </Button>
            </div>
          )}

          {payMethod && (
            <div className="space-y-2">
              <Label>{t("game_fee_receipt")}</Label>
              <label
                className={cn(
                  "flex min-h-14 w-full items-center justify-center gap-2 rounded-xl border border-dashed bg-card px-3 text-sm font-medium transition-colors",
                  uploading
                    ? "cursor-wait border-input text-muted-foreground"
                    : receiptUrl
                      ? "cursor-default border-primary/30 bg-primary/5 text-success-ink"
                      : "cursor-pointer border-border text-foreground hover:border-primary/40",
                )}
              >
                {uploading ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : receiptUrl ? (
                  <Check className="h-4 w-4" />
                ) : (
                  <Upload className="h-4 w-4 text-primary" />
                )}
                {uploading
                  ? t("common_saving")
                  : receiptUrl
                    ? t("game_fee_receipt_ok")
                    : t("game_fee_receipt")}
                <input
                  type="file"
                  accept="image/*,.heic,.heif"
                  className="sr-only"
                  onChange={handleFile}
                  disabled={uploading || busy}
                />
              </label>
              {uploading && <div role="status" className="space-y-1">
              <progress className="w-full accent-primary" max={100} value={progress} />
              <p className="text-xs text-muted-foreground">{lang === "ar" ? "رفع الإيصال" : "Uploading receipt"} · {progress}% {attempt > 1 ? (lang === "ar" ? "· إعادة المحاولة " : "· Retry ") + attempt : ""}</p>
            </div>}
            <p className="text-xs text-muted-foreground">
                {t("game_fee_receipt_hint")}
              </p>
            </div>
          )}
            </>
          )}

          {isPay && game.host_pays && (
            <p className="rounded-lg border border-attention-300/60 bg-attention-50 p-2.5 text-[11px] text-warning-ink ">
              {t("games_host_cover_note")}
            </p>
          )}
        </div>

        <DialogFooter className="sticky bottom-0 z-10 -mx-1 gap-2 border-t border-[#344b5b] bg-[#0c1c29] px-1 pt-3 pb-[env(safe-area-inset-bottom)] sm:gap-2">
          <Button variant="outline" size="lg" className="h-12 w-full text-base sm:w-auto" disabled={uploading || busy} onClick={() => onOpenChange(false)}>
            {t("common_cancel")}
          </Button>
          <Button size="lg" onClick={submit} disabled={!canSubmit} className="h-12 w-full gap-1 rounded-xl !bg-[#d4ff32] !text-[#081622] text-base font-bold sm:w-auto">
            <Wallet className="h-4 w-4" />
            {busy
              ? t("common_saving")
              : isFree
                ? t("games_free_join")
                : isPay
                  ? t("games_share_pay_submit")
                  : isRent
                    ? t("games_rent_submit_button")
                    : t("games_share_pay_join")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}