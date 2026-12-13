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
  Clock3,
  ArrowUpRight,
  Plus,
  X,
  ShieldCheck,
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
  const [copied, setCopied] = useState<string | null>(null);
  const [guestsExpanded, setGuestsExpanded] = useState(false);

  useEffect(() => {
    if (open) {
      setGuests([]);
      setPayMethod(null);
      setReceiptUrl("");
      setUploading(false);
      setCopied(null);
      setGuestsExpanded(false);
    }
  }, [open]);

  const handleFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    void uploadReceipt(file);
  };

  const uploadReceipt = async (file: File) => {
    setUploading(true);
    try {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) throw new Error("not signed in");
      const ext = file.name.split(".").pop()?.toLowerCase() || "jpg";
      const path = `${user.id}/${Date.now()}.${ext}`;
      const { error } = await supabase.storage
        .from("game-fee-receipts")
        .upload(path, file, { cacheControl: "3600", contentType: file.type });
      if (error) throw error;
      setReceiptUrl(path);
      toast.success(t("game_fee_receipt_ok"));
    } catch {
      toast.error(t("game_fee_receipt_fail"));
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
      onOpenChange(false);
      onSuccess?.();
    } catch (err) {
      const raw = errorMessage(err, t("common_error"));
      // Kashier can still confirm a card transaction while the user switches
      // to InstaPay/wallet. Never override the database double-payment guard.
      if (raw.includes("Card checkout is in progress or already paid")) {
        toast.error(lang === "ar"
          ? "في عملية دفع بالبطاقة لنفس الحجز. لو ما دفعتش بالبطاقة، استنى انتهاء مهلة العملية (15 دقيقة من بدايتها) وبعدها اضغط إرسال الدفع تاني. لو المبلغ اتخصم، ما تدفعش مرة تانية وتواصل مع الدعم."
          : "A card checkout exists for this booking. If you did not pay by card, wait for its 15-minute checkout window to expire, then submit this receipt again. If your card was charged, do not pay twice; contact support.",
          { duration: 11000 });
      } else {
        toast.error(raw);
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

  const numberOfPlayers = mode === "join" ? 1 + guests.length : 1;
  const availableSpots = game.max_players != null && game.participants_count != null
    ? Math.max(0, game.max_players - game.participants_count) : null;
  const isArabic = lang === "ar";
  const stepTitle = isRent ? t("games_rent_title") : isPay ? t("games_share_pay_title") : isFree
    ? t("games_free_join_title") : isArabic ? "احجز مكانك" : "Secure your spot";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto overflow-x-hidden border border-[#344b5b] bg-[#0c1c29] p-0 shadow-2xl sm:max-w-[470px] sm:rounded-[20px] [&>button]:right-4 [&>button]:top-4 [&>button]:rounded-lg [&>button]:bg-white/15 [&>button]:p-1.5 [&>button]:text-white [&>button]:opacity-100 [&>button]:hover:bg-white/25">
        <DialogHeader className="space-y-1 bg-gradient-to-br from-[#081622] to-[#203544] px-5 py-5 text-start text-white sm:px-6">
          <div className="text-[10px] font-extrabold tracking-[.17em] text-[#d9ff55]">PLAYZA / {isArabic ? "حجز ماتش" : "JOIN A MATCH"}</div>
          <DialogTitle className="text-start text-[23px] font-black tracking-tight text-white">{stepTitle} <span className="text-[#d9ff55]">✦</span></DialogTitle>
          <DialogDescription className="text-start text-xs text-white/75">
            {isFree ? (isArabic ? "اختار ضيوفك وأكد الحجز." : "Add guests if you like, then join.")
              : isArabic ? "اختار طريقة الدفع وارفع إيصال التحويل." : "Choose how to pay, then upload your receipt."}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 bg-[#0c1c29] px-4 pb-5 pt-4 text-[#f4f7fa] sm:px-6">
          {mode === "join" && (
            <section aria-label={isArabic ? "ملخص الحجز" : "Booking summary"} className="overflow-hidden rounded-xl border border-[#344b5b] bg-[#142635]">
              <div className="flex items-start justify-between gap-2 px-4 pb-3 pt-3.5">
                <div className="min-w-0">
                  <p className="mb-1 text-[10px] font-extrabold tracking-[.08em] text-[#d4ff32]">🏐 {isArabic ? "تفاصيل الماتش" : "MATCH DETAILS"}</p>
                  <h3 className="text-base font-black leading-snug text-[#f4f7fa]">{game.title}</h3>
                </div>
                {availableSpots != null && (
                  <span className="shrink-0 rounded-md bg-[#eaf2ce] px-2.5 py-1.5 text-[10px] font-bold text-[#41551d]">
                    {availableSpots} {isArabic ? "أماكن" : "SPOTS"}
                  </span>
                )}
              </div>
              <div className="flex flex-wrap gap-x-3 gap-y-1.5 border-t border-[#344b5b] px-4 py-3 text-xs font-semibold text-[#c4d3de]">
                {game.game_date && <span className="inline-flex items-center gap-1.5"><CalendarDays className="h-3.5 w-3.5 text-[#d4ff32]" />{game.game_date}</span>}
                {game.start_time && <span className="inline-flex items-center gap-1.5"><Clock3 className="h-3.5 w-3.5 text-[#d4ff32]" />{formatTime12h(game.start_time, lang)}</span>}
                {(game.playground?.name || game.location || game.area) && <span className="inline-flex items-center gap-1.5"><MapPin className="h-3.5 w-3.5 text-[#d4ff32]" /><span>{[game.playground?.name ?? game.location, game.area].filter(Boolean).join(" · ")}</span></span>}
              </div>
              {noPlaces && <p role="alert" className="border-t border-[#ead8db] bg-red-50 px-4 py-2 text-xs font-semibold text-red-800">{isArabic ? "الماتش كامل. لا يمكن الانضمام." : "This game is full. Joining is not available."}</p>}
            </section>
          )}

          {mode === "join" && (
            <section aria-label={isArabic ? "الضيوف" : "Guests"} className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h3 className="inline-flex items-center gap-2 text-sm font-extrabold text-[#f4f7fa]"><Users className="h-4 w-4 text-[#d4ff32]" />{isArabic ? "جايب أصحابك؟" : "Bringing friends?"} <span className="text-[11px] font-normal text-[#c4d3de]">{isArabic ? "اختياري" : "Optional"}</span></h3>
                <button type="button" onClick={() => setGuestsExpanded(v => !v)} disabled={busy}
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-[#344b5b] bg-[#0c1c29] px-3 text-xs font-extrabold text-[#d4ff32] hover:bg-[#203544] disabled:opacity-50"
                  aria-expanded={guestsExpanded}>
                  <Plus className="h-4 w-4" />{isArabic ? "إضافة ضيف" : "Add guest"}
                </button>
              </div>
              {(guestsExpanded || guests.length > 0) && (
                <div className="space-y-2 rounded-xl border border-[#344b5b] bg-[#142635] p-3">
                  {guests.map((guest,index) => (
                    <div key={index} className="space-y-2 rounded-lg border border-[#344b5b] bg-[#0c1c29] p-3">
                      <div className="flex items-center gap-2">
                        <label className="min-w-0 flex-1 text-[11px] font-bold text-[#c4d3de]">{isArabic ? "اسم الضيف" : "Guest name"} {index+1}
                          <input maxLength={100} disabled={busy} className="mt-1 min-h-10 w-full rounded-lg border border-[#344b5b] bg-[#0c1c29] px-3 text-sm font-medium text-[#f4f7fa] focus-visible:outline-[#d4ff32]" value={guest.name} placeholder={isArabic ? "الاسم بالكامل" : "Full name"} onChange={e=>setGuests(rows=>rows.map((g,i)=>i===index?{...g,name:e.target.value}:g))}/>
                        </label>
                        <button type="button" aria-label={isArabic ? "حذف الضيف" : "Remove guest"} disabled={busy}
                          className="mt-5 grid h-9 w-9 shrink-0 place-items-center rounded-lg text-[#d4ff32] hover:bg-[#203544] disabled:opacity-50"
                          onClick={()=>setGuests(rows=>rows.filter((_,i)=>i!==index))}><X className="h-4 w-4" /></button>
                      </div>
                      {game.gender && game.gender !== "mixed" && (
                        <label className="block text-xs font-semibold text-[#c4d3de]">{isArabic ? "النوع" : "Gender"}
                          <select disabled={busy} value={guest.gender} onChange={e=>setGuests(rows=>rows.map((g,i)=>i===index?{...g,gender:e.target.value}:g))}
                            className="mt-1 h-10 w-full rounded-lg border border-[#344b5b] bg-[#0c1c29] px-3 text-sm text-[#f4f7fa]">
                            <option value="">{isArabic ? "اختار" : "Choose"}</option><option value="male">{isArabic ? "ذكر" : "Male"}</option><option value="female">{isArabic ? "أنثى" : "Female"}</option>
                          </select>
                        </label>
                      )}
                      {(game.min_age != null || game.max_age != null) && (
                        <label className="block text-xs font-semibold text-[#c4d3de]">{isArabic ? "العمر" : "Age"}
                          <input type="number" disabled={busy} min={game.min_age ?? 0} max={game.max_age ?? 100}
                            className="mt-1 h-10 w-full rounded-lg border border-[#344b5b] bg-[#0c1c29] px-3 text-sm text-[#f4f7fa]"
                            value={guest.age} onChange={e=>setGuests(rows=>rows.map((g,i)=>i===index?{...g,age:e.target.value}:g))}/>
                        </label>
                      )}
                    </div>
                  ))}
                  <button type="button" disabled={busy || guests.length >= 20 || noPlaces}
                    className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-[#344b5b] bg-[#0c1c29] px-3 text-xs font-bold text-[#d4ff32] hover:bg-[#203544] disabled:opacity-40"
                    onClick={()=>setGuests(rows=>[...rows,{name:"",gender:"",age:""}])}><Plus className="h-3.5 w-3.5" />{isArabic ? "ضيف آخر" : "Another guest"}</button>
                  {!guestsValid && <p className="text-xs font-semibold text-red-700">{isArabic ? "راجع بيانات الضيوف." : "Please complete guest details."}</p>}
                </div>
              )}
            </section>
          )}

          <section className="flex items-center justify-between gap-3 rounded-xl border border-[#344b5b] bg-[#203544] px-4 py-3" aria-live="polite">
            <div>
              <p className="text-[10px] font-extrabold tracking-wider text-[#c4d3de]">{isArabic ? "الإجمالي" : "TOTAL TO PAY"}</p>
              <p className="mt-1 text-xs font-bold text-[#c4d3de]">
                {isFree ? (isArabic ? "الماتش مجاني" : "Free game") : mode === "join" ? `${numberOfPlayers} ${isArabic ? "لاعب" : numberOfPlayers === 1 ? "player" : "players"} × ${formatMoney(game.share_price ?? 0, lang)}` : game.title}
              </p>
            </div>
            <span className="shrink-0 text-2xl font-black tracking-tight text-[#d4ff32]">{isFree ? t("games_free_label") : formatMoney(amount, lang)}</span>
          </section>

          {!isFree && amount <= 0 && <p className="text-xs text-[#c4d3de]">{t("games_share_unavailable")}</p>}

          {!isFree && (
            <section className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-extrabold text-[#f4f7fa]">{isArabic ? "طريقة الدفع" : "Payment method"}</h3>
                <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-[#c4d3de]"><ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />{isArabic ? "دفع آمن" : "Secure payment"}</span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {PAY_METHODS.map(({value,icon:Icon,disabled}) => {
                  const selected=payMethod === value;
                  return <button key={value} type="button" disabled={disabled || busy || uploading}
                    aria-pressed={selected} onClick={()=>{setPayMethod(value);setReceiptUrl("");}}
                    className={cn("relative flex min-h-[66px] items-center gap-2 rounded-xl border-2 px-3 text-start transition-colors disabled:opacity-50",
                      selected ? "border-[#d4ff32] bg-[#203544] shadow-[0_0_0_2px_#344b5b]" : "border-[#344b5b] bg-[#0c1c29] hover:border-[#d4ff32]")}>
                    <span className={cn("grid h-9 w-9 shrink-0 place-items-center rounded-lg text-[#d4ff32]",selected?"bg-[#344b5b]":"bg-[#203544]")}><Icon className="h-5 w-5" /></span>
                    <span className="min-w-0 text-xs font-extrabold text-[#f4f7fa]">{t(`game_fee_method_${value}`)}</span>
                    {selected && <Check className="absolute right-1.5 top-1.5 h-3.5 w-3.5 text-[#d4ff32]" />}
                  </button>;
                })}
              </div>
              {payMethod === "instapay" && (
                <div className="space-y-2 rounded-xl border border-[#344b5b] bg-[#142635] p-3">
                  <p className="text-[11px] font-bold text-[#c4d3de]">{t("checkout_instapay_link")}</p>
                  <div className="flex items-center gap-2">
                    <p className="min-w-0 flex-1 truncate text-xs font-bold text-[#d4ff32]" title={INSTAPAY_LINK} dir="ltr">{INSTAPAY_LINK}</p>
                    <button type="button" className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-[#344b5b] bg-[#0c1c29] text-[#d4ff32]" onClick={()=>copy("instapay",INSTAPAY_LINK)}
                      aria-label={t("checkout_copy")}>{copied==="instapay"?<Check className="h-4 w-4"/>:<Copy className="h-4 w-4"/>}</button>
                  </div>
                  <a href={INSTAPAY_LINK} target="_blank" rel="noopener noreferrer" className="flex min-h-11 items-center justify-center gap-2 rounded-xl bg-[#d9ff55] px-4 text-sm font-black text-[#2a1743] hover:bg-[#ceef50]">
                    {isArabic ? "افتح InstaPay للدفع" : "Open InstaPay to Pay"}<ArrowUpRight className="h-4 w-4" />
                  </a>
                </div>
              )}
              {payMethod === "e_wallet" && (
                <div className="space-y-2 rounded-xl border border-[#344b5b] bg-[#142635] p-3">
                  <p className="text-[11px] font-bold text-[#c4d3de]">{t("checkout_e_wallet_number")}</p>
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-lg font-black text-[#d4ff32]" dir="ltr">{E_WALLET_NUMBER}</p>
                    <button type="button" className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-[#344b5b] bg-[#0c1c29] px-3 text-xs font-bold text-[#d4ff32]" onClick={()=>copy("ewallet",E_WALLET_NUMBER)}>
                      {copied==="ewallet"?<Check className="h-4 w-4"/>:<Copy className="h-4 w-4"/>}{t("checkout_copy")}
                    </button>
                  </div>
                </div>
              )}
              {payMethod && (
                <div className="space-y-2">
                  <label className={cn("flex min-h-12 w-full cursor-pointer items-center justify-center gap-2 rounded-xl border-2 px-3 text-sm font-black transition-colors",
                    receiptUrl ? "border-[#69a65e] bg-[#eff8e8] text-[#27652c]" : "border-[#344b5b] bg-[#d4ff32] text-[#081622] hover:bg-[#c1ed29]",
                    uploading && "cursor-wait opacity-70")}>
                    {uploading ? <Loader2 className="h-4 w-4 animate-spin"/> : receiptUrl ? <Check className="h-4 w-4"/> : <Upload className="h-4 w-4"/>}
                    {uploading ? t("common_saving") : receiptUrl ? t("game_fee_receipt_ok") : isArabic ? "دفعت؟ ارفع صورة الإيصال" : "I've Paid — Upload Receipt"}
                    <input className="sr-only" type="file" accept="image/*" disabled={uploading || busy} onChange={handleFile}/>
                  </label>
                  {receiptUrl && <p className="text-center text-[11px] font-semibold text-[#426840]">{isArabic ? "تم رفع الإيصال. أكد الحجز لإرساله للمراجعة." : "Receipt uploaded. Confirm below to submit for review."}</p>}
                </div>
              )}
            </section>
          )}
          {isPay && game.host_pays && <p className="rounded-lg border border-amber-200 bg-amber-50 p-2 text-xs text-amber-900">{t("games_host_cover_note")}</p>}
          <Button type="button" onClick={submit} disabled={!canSubmit}
            className="min-h-12 w-full rounded-xl bg-[#d4ff32] text-sm font-black text-[#081622] hover:bg-[#c1ed29] disabled:opacity-40">
            {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin"/> : <Check className="mr-2 h-4 w-4"/>}
            {busy ? t("common_saving") : isFree ? t("games_free_join") : isRent ? t("games_rent_submit_button") : isPay ? t("games_share_pay_submit") : isArabic ? "تأكيد الحجز وإرسال الإيصال" : "Confirm Booking & Submit Receipt"}
          </Button>
          {!isFree && <p className="text-center text-[11px] leading-snug text-[#c4d3de]">{isArabic ? "سيتم مراجعة إيصال الدفع قبل اعتماد الدفع." : "Payment receipts are reviewed before payment approval."}</p>}
        </div>
      </DialogContent>
    </Dialog>
  );
}
