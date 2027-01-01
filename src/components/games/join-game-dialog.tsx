"use client";

import { useEffect, useRef, useState } from "react";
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
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import {
  E_WALLET_NUMBER,
  INSTAPAY_LINK,
  formatMoney,
  formatTime12h,
} from "@/lib/constants";
import { createClient } from "@/lib/supabase/client";
import {useCloudflareApplication,applicationRequest} from "@/lib/cloudflare/application-client";
import {uploadNativeMatchReceipt} from "@/lib/cloudflare/match-receipt-client";
import { useJoinFriendlyGame, usePayGameShare, usePayRentRemaining } from "@/lib/queries";
import { errorMessage } from "@/lib/utils";

type PayMethod = "instapay" | "e_wallet" | "wallet";

const PAY_METHODS: { value: PayMethod; icon: typeof Wallet; disabled?: boolean }[] =
  [
    { value: "instapay", icon: LinkIcon },
    { value: "e_wallet", icon: Wallet },
    { value: "wallet", icon: Wallet },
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
    reserved_count?: number;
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
  const cloudflare=useCloudflareApplication();
  const requestId=useRef<string|null>(null);
  const [nativeRentQuote,setNativeRentQuote]=useState<number|null>(null);
  const [rentQuoteError,setRentQuoteError]=useState(false);
  const [walletBalance,setWalletBalance]=useState<number|null>(null);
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
  const submissionLock = useRef(false);
  const [submitted, setSubmitted] = useState(false);
  const [guestsExpanded, setGuestsExpanded] = useState(false);

  useEffect(() => {
    if (open) {
      submissionLock.current = false;
      requestId.current=crypto.randomUUID();setWalletBalance(null);
      setSubmitted(false);
      setGuests([]);
      setPayMethod(null);
      setReceiptUrl("");
      setUploading(false);
      setCopied(null);
      setGuestsExpanded(false);
    }
  }, [open]);
  useEffect(()=>{if(!open||!cloudflare||mode!=="join"||game.host_pays)return;let alive=true;applicationRequest<{balancePiastres:number}>("/api/cloudflare/account/wallet").then(x=>{if(alive)setWalletBalance(x.balancePiastres);}).catch(()=>{});return()=>{alive=false;};},[open,cloudflare,mode,game.host_pays]);

  useEffect(()=>{setNativeRentQuote(null);setRentQuoteError(false);if(!open||!cloudflare||!isRent)return;let alive=true;applicationRequest<{amountPiastres:number}>("/api/cloudflare/account/match-rent-quote",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({gameId:game.id})}).then(q=>{if(alive)setNativeRentQuote(q.amountPiastres/100);}).catch(()=>{if(alive)setRentQuoteError(true);});return()=>{alive=false;};},[open,cloudflare,isRent,game.id]);
  const handleFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    void uploadReceipt(file);
  };

  const uploadReceipt = async (file: File) => {
    setUploading(true);
    try {
      if(cloudflare){setReceiptUrl(await uploadNativeMatchReceipt(file));return;}
      const supabase=createClient();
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
    ? (cloudflare?(nativeRentQuote??0):(rentRemaining??0))
    : game.host_pays
      ? mode === "pay"
        ? game.host_total ?? 0
        : 0
      : (game.share_price ?? 0) * (mode === "join" ? 1 + guests.length : 1);
  const isFree = game.host_pays === true && mode === "join";
  const busy = join.isPending || pay.isPending || rentPay.isPending;

  const occupied = game.reserved_count ?? game.participants_count;
  const noPlaces = mode === "join" && (game.status === "full" || (game.max_players != null && occupied != null && occupied + 1 + guests.length > game.max_players));

  const submit = async () => {
    if (noPlaces || submissionLock.current || busy || uploading || (isRent&&cloudflare&&!(nativeRentQuote&&nativeRentQuote>0))) return;
    if (!isFree && (!payMethod || (payMethod!=="wallet"&&!receiptUrl))) return;
    submissionLock.current = true;
    if (isFree) {
      try {
        await join.mutateAsync({
          gameId: game.id,
          guests,
          inviteCode,
          payMethod: null,
          payReceiptUrl: null,requestId:requestId.current??undefined,expectedAmountPiastres:0,
        });
        toast.success(`${game.title} · ${t("community_joined")}`);
        setSubmitted(true);
        onOpenChange(false);
        onSuccess?.();
      } catch (err) {
        submissionLock.current = false;
        toast.error(errorMessage(err, t("common_error")));
      }
      return;
    }
    if (!payMethod) return;
    if (!receiptUrl&&payMethod!=="wallet") {
      toast.error(t("game_fee_receipt_required"));
      return;
    }
    try {
      if(payMethod==="wallet"&&(!cloudflare||mode!=="join"))throw new Error("Wallet can cover only a new match booking.");
      if (isPay) {
        await pay.mutateAsync({
          gameId: game.id,
          payMethod:payMethod==="wallet"?null:payMethod,
          payReceiptUrl: receiptUrl,expectedAmountPiastres:Math.round(amount*100),
        });
        toast.success(t("games_share_submitted"));
      } else if (isRent) {
        await rentPay.mutateAsync({
          gameId: game.id,
          payMethod:payMethod==="wallet"?null:payMethod,
          payReceiptUrl: receiptUrl,expectedAmountPiastres:Math.round(amount*100),
        });
        toast.success(t("games_rent_submitted"));
      } else {
        await join.mutateAsync({
          gameId: game.id,
          guests,
          inviteCode,
          payMethod,
          payReceiptUrl: payMethod==="wallet"?null:receiptUrl,requestId:requestId.current??undefined,expectedAmountPiastres:Math.round(amount*100),
        });
        toast.success(cloudflare&&payMethod!=="wallet"?(lang==="ar"?"تم إرسال الحجز للمراجعة.":"Booking submitted for review."):`${game.title} · ${t("community_joined")}`);
      }
      setSubmitted(true);
      onOpenChange(false);
      onSuccess?.();
    } catch (err) {
      submissionLock.current = false;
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
  const canSubmit = !submitted && !noPlaces && guestsValid && (isFree
    ? !busy
    : !!payMethod &&
      (payMethod==="wallet"?(walletBalance??-1)>=Math.round(amount*100):!!receiptUrl) &&
      !uploading &&
      !busy &&
      amount > 0);

  const numberOfPlayers = mode === "join" ? 1 + guests.length : 1;
  const availableSpots = game.max_players != null && occupied != null
    ? Math.max(0, game.max_players - occupied) : null;
  const isArabic = lang === "ar";
  const stepTitle = isRent ? t("games_rent_title") : isPay ? t("games_share_pay_title") : isFree
    ? t("games_free_join_title") : isArabic ? "احجز مكانك" : "Secure your spot";

  if(cloudflare&&isRent&&(nativeRentQuote===null||nativeRentQuote===0))return <Dialog open={open} onOpenChange={onOpenChange}><DialogContent><DialogHeader><DialogTitle>{stepTitle}</DialogTitle><DialogDescription>{rentQuoteError?(isArabic?'تعذر تأكيد باقي المبلغ. ما تعملش تحويل؛ تواصل مع الدعم لو كنت دفعت.':'Unable to verify the balance. Do not transfer; contact support if you have paid.'):nativeRentQuote===0?(isArabic?'تم تغطية المبلغ المطلوب.':'The required amount is covered.'):(isArabic?'بنتأكد من المبلغ المتبقي.':'Verifying the remaining amount.')}</DialogDescription></DialogHeader><Button onClick={()=>onOpenChange(false)}>{isArabic?'إغلاق':'Close'}</Button></DialogContent></Dialog>;
  return (
    <Dialog open={open && !submitted} onOpenChange={value => { if (!busy && !submissionLock.current) onOpenChange(value); }}>
      <DialogContent className="!flex max-h-[94dvh] w-[calc(100%_-_1rem)] flex-col gap-0 overflow-hidden rounded-2xl border border-white/15 bg-[#003c33] p-0 text-white shadow-[0_20px_80px_rgba(0,30,24,.25)] sm:max-w-[460px] [&>button]:end-4 [&>button]:start-auto [&>button]:top-4 [&>button]:grid [&>button]:h-9 [&>button]:w-9 [&>button]:place-items-center [&>button]:rounded-full [&>button]:bg-white/10 [&>button]:text-white [&>button]:opacity-100 [&>button]:hover:bg-white/20">
        <DialogHeader className="shrink-0 space-y-1 border-b border-white/10 px-5 py-4 pe-16 text-start text-white">
          <DialogTitle className="text-start text-xl font-bold leading-snug text-white">{stepTitle}</DialogTitle>
          <DialogDescription className="sr-only">
            {isFree ? (isArabic ? "اختار ضيوفك وأكد الحجز." : "Add guests if you like, then join.")
              : isArabic ? "اختار طريقة الدفع وارفع إيصال التحويل." : "Choose how to pay, then upload your receipt."}
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-4 py-4 text-[#f4f7fa] sm:px-5">
          {mode === "join" && (
            <section aria-label={isArabic ? "ملخص الحجز" : "Booking summary"} className="overflow-hidden border-b border-white/10 pb-3">
              <div className="flex items-start justify-between gap-2 pb-2">
                <div className="min-w-0">
                  <h3 className="text-base font-bold leading-snug text-[#f4f7fa]">{game.title}</h3>
                </div>
                {availableSpots != null && (
                  <span className="shrink-0 rounded-full bg-white/10 px-2.5 py-1 text-xs font-medium text-[#e4e526]">
                    {availableSpots} {isArabic ? "أماكن" : "SPOTS"}
                  </span>
                )}
              </div>
              <div className="flex flex-wrap gap-x-3 gap-y-1.5 text-xs font-medium text-[#c5ded7]">
                {game.game_date && <span className="inline-flex items-center gap-1.5"><CalendarDays className="h-3.5 w-3.5 text-[#e4e526]" />{game.game_date}</span>}
                {game.start_time && <span className="inline-flex items-center gap-1.5"><Clock3 className="h-3.5 w-3.5 text-[#e4e526]" />{formatTime12h(game.start_time, lang)}</span>}
                {(game.playground?.name || game.location || game.area) && <span className="inline-flex items-center gap-1.5"><MapPin className="h-3.5 w-3.5 text-[#e4e526]" /><span>{[game.playground?.name ?? game.location, game.area].filter(Boolean).join(" · ")}</span></span>}
              </div>
              {noPlaces && <p role="alert" className="border-t border-[#ead8db] bg-red-50 px-4 py-2 text-xs font-semibold text-red-800">{isArabic ? "الماتش كامل. لا يمكن الانضمام." : "This game is full. Joining is not available."}</p>}
            </section>
          )}

          {mode === "join" && (
            <section aria-label={isArabic ? "الضيوف" : "Guests"} className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h3 className="inline-flex items-center gap-2 text-sm font-extrabold text-[#f4f7fa]"><Users className="h-4 w-4 text-[#e4e526]" />{isArabic ? "الضيوف" : "Guests"} <span className="text-[11px] font-normal text-[#c5ded7]">{isArabic ? "اختياري" : "Optional"}</span></h3>
                <button type="button" onClick={() => { setGuestsExpanded(true); if (!guests.length) setGuests([{name:"",gender:"",age:""}]); }} disabled={busy}
                  className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-white/10 px-3 text-xs font-semibold text-[#e4e526] hover:bg-white/15 disabled:opacity-50"
                  aria-expanded={guestsExpanded}>
                  <Plus className="h-4 w-4" />{isArabic ? "إضافة ضيف" : "Add guest"}
                </button>
              </div>
              {(guestsExpanded || guests.length > 0) && (
                <div className="space-y-2 rounded-xl border border-[#367568] bg-[#06493e] p-3">
                  {guests.map((guest,index) => (
                    <div key={index} className="space-y-2 rounded-lg border border-[#367568] bg-[#003c33] p-3">
                      <div className="flex items-center gap-2">
                        <label className="min-w-0 flex-1 text-[11px] font-bold text-[#c5ded7]">{isArabic ? "اسم الضيف" : "Guest name"} {index+1}
                          <input maxLength={100} disabled={busy} className="mt-1 min-h-10 w-full rounded-lg border border-[#367568] bg-[#003c33] px-3 text-base font-medium text-[#f4f7fa] focus-visible:outline-[#e4e526]" value={guest.name} placeholder={isArabic ? "الاسم بالكامل" : "Full name"} onChange={e=>setGuests(rows=>rows.map((g,i)=>i===index?{...g,name:e.target.value}:g))}/>
                        </label>
                        <button type="button" aria-label={isArabic ? "حذف الضيف" : "Remove guest"} disabled={busy}
                          className="mt-5 grid h-9 w-9 shrink-0 place-items-center rounded-lg text-[#e4e526] hover:bg-[#07594c] disabled:opacity-50"
                          onClick={()=>setGuests(rows=>rows.filter((_,i)=>i!==index))}><X className="h-4 w-4" /></button>
                      </div>
                      {game.gender && game.gender !== "mixed" && (
                        <label className="block text-xs font-semibold text-[#c5ded7]">{isArabic ? "النوع" : "Gender"}
                          <select disabled={busy} value={guest.gender} onChange={e=>setGuests(rows=>rows.map((g,i)=>i===index?{...g,gender:e.target.value}:g))}
                            className="mt-1 h-10 w-full rounded-lg border border-[#367568] bg-[#003c33] px-3 text-base text-[#f4f7fa]">
                            <option value="">{isArabic ? "اختار" : "Choose"}</option><option value="male">{isArabic ? "ذكر" : "Male"}</option><option value="female">{isArabic ? "أنثى" : "Female"}</option>
                          </select>
                        </label>
                      )}
                      {(game.min_age != null || game.max_age != null) && (
                        <label className="block text-xs font-semibold text-[#c5ded7]">{isArabic ? "العمر" : "Age"}
                          <input type="number" disabled={busy} min={game.min_age ?? 0} max={game.max_age ?? 100}
                            className="mt-1 h-10 w-full rounded-lg border border-[#367568] bg-[#003c33] px-3 text-base text-[#f4f7fa]"
                            value={guest.age} onChange={e=>setGuests(rows=>rows.map((g,i)=>i===index?{...g,age:e.target.value}:g))}/>
                        </label>
                      )}
                    </div>
                  ))}
                  <button type="button" disabled={busy || guests.length >= 20 || noPlaces}
                    className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-[#367568] bg-[#003c33] px-3 text-xs font-bold text-[#e4e526] hover:bg-[#07594c] disabled:opacity-40"
                    onClick={()=>setGuests(rows=>[...rows,{name:"",gender:"",age:""}])}><Plus className="h-3.5 w-3.5" />{isArabic ? "ضيف آخر" : "Another guest"}</button>
                  {!guestsValid && <p className="text-xs font-semibold text-red-200">{isArabic ? "راجع بيانات الضيوف." : "Please complete guest details."}</p>}
                </div>
              )}
            </section>
          )}

          <section className="flex items-center justify-between gap-3 rounded-xl bg-[#e4e526] px-4 py-4 text-[#003c33] ring-1 ring-white/10" aria-live="polite">
            <div>
              <p className="text-xs font-semibold text-[#003c33]">{isArabic ? "الإجمالي" : "TOTAL TO PAY"}</p>
              <p className="mt-1 text-xs font-medium text-[#164c40]">
                {isFree ? (isArabic ? "الماتش مجاني" : "Free game") : mode === "join" ? `${numberOfPlayers} ${isArabic ? "لاعب" : numberOfPlayers === 1 ? "player" : "players"} × ${formatMoney(game.share_price ?? 0, lang)}` : game.title}
              </p>
            </div>
            <span className="shrink-0 text-3xl font-bold tabular-nums tracking-tight text-[#003c33]">{isFree ? t("games_free_label") : formatMoney(amount, lang)}</span>
          </section>

          {!isFree && amount <= 0 && <p className="text-xs text-[#c5ded7]">{t("games_share_unavailable")}</p>}

          {!isFree && (
            <section className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-extrabold text-[#f4f7fa]">{isArabic ? "طريقة الدفع" : "Payment method"}</h3>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {PAY_METHODS.filter(({value})=>value!=="wallet"||cloudflare&&mode==="join"&&walletBalance!==null).map(({value,icon:Icon,disabled}) => {
                  const selected=payMethod === value;
                  return <button key={value} type="button" disabled={disabled || busy || uploading || (value==="wallet"&&(walletBalance??-1)<Math.round(amount*100))}
                    aria-pressed={selected} onClick={()=>{if (payMethod !== value) {setPayMethod(value);setReceiptUrl("");}}}
                    className={cn("relative flex min-h-14 items-center gap-2 rounded-xl border px-3 text-start transition-[background-color,border-color,transform] duration-200 ease-[cubic-bezier(.2,.8,.2,1)] active:scale-[.98] motion-reduce:transition-none disabled:opacity-50",
                      selected ? "border-[#e4e526] bg-[#07594c]" : "border-white/15 bg-white/5 hover:border-[#e4e526]")}>
                    <span className={cn("grid h-9 w-9 shrink-0 place-items-center rounded-lg text-[#e4e526]",selected?"bg-[#367568]":"bg-[#07594c]")}><Icon className="h-5 w-5" strokeWidth={1.5} /></span>
                    <span className="min-w-0 text-xs font-extrabold text-[#f4f7fa]">{value==="wallet"?(isArabic?"محفظة Playza":"Playza Wallet"):t(`game_fee_method_${value}`)}</span>
                    {selected && <Check className="absolute end-1.5 top-1.5 h-3.5 w-3.5 text-[#e4e526]" />}
                  </button>;
                })}
              </div>
              {payMethod === "instapay" && (
                <div className="space-y-2 rounded-xl border border-[#367568] bg-[#06493e] p-3">
                  <p className="text-[11px] font-bold text-[#c5ded7]">{t("checkout_instapay_link")}</p>
                  <div className="flex items-center gap-2">
                    <p className="min-w-0 flex-1 truncate text-xs font-bold text-[#e4e526]" title={INSTAPAY_LINK} dir="ltr">{INSTAPAY_LINK}</p>
                    <button type="button" className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-[#367568] bg-[#003c33] text-[#e4e526]" onClick={()=>copy("instapay",INSTAPAY_LINK)}
                      aria-label={t("checkout_copy")}>{copied==="instapay"?<Check className="h-4 w-4"/>:<Copy className="h-4 w-4"/>}</button>
                  </div>
                  <a href={INSTAPAY_LINK} target="_blank" rel="noopener noreferrer" className="flex min-h-11 items-center justify-between gap-2 rounded-lg bg-white/10 px-3 text-sm font-semibold text-white hover:bg-white/15">
                    {isArabic ? "افتح InstaPay للدفع" : "Open InstaPay to Pay"}<span className="grid h-7 w-7 place-items-center rounded-full bg-white/10"><ArrowUpRight className="h-4 w-4" strokeWidth={1.5} /></span>
                  </a>
                </div>
              )}
              {payMethod === "e_wallet" && (
                <div className="space-y-2 rounded-xl border border-[#367568] bg-[#06493e] p-3">
                  <p className="text-[11px] font-bold text-[#c5ded7]">{t("checkout_e_wallet_number")}</p>
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-lg font-black text-[#e4e526]" dir="ltr">{E_WALLET_NUMBER}</p>
                    <button type="button" className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-[#367568] bg-[#003c33] px-3 text-xs font-bold text-[#e4e526]" onClick={()=>copy("ewallet",E_WALLET_NUMBER)}>
                      {copied==="ewallet"?<Check className="h-4 w-4"/>:<Copy className="h-4 w-4"/>}{t("checkout_copy")}
                    </button>
                  </div>
                </div>
              )}
              {payMethod==="wallet"&&<p className="rounded-xl bg-[#06493e] p-3 text-xs font-semibold">{isArabic?"الرصيد المتاح":"Available balance"}: {formatMoney((walletBalance??0)/100,lang)}</p>}
              {payMethod && payMethod!=="wallet" && (
                <div className="space-y-2">
                  <label className={cn("flex min-h-12 w-full cursor-pointer items-center justify-center gap-2 rounded-xl border-2 px-3 text-sm font-black transition-colors",
                    receiptUrl ? "border-[#69a65e] bg-[#eff8e8] text-[#27652c]" : "border-dashed border-[#637887] bg-[#06493e] text-[#f4f7fa] hover:border-[#e4e526]",
                    uploading && "cursor-wait opacity-70")}>
                    {uploading ? <Loader2 className="h-4 w-4 animate-spin"/> : receiptUrl ? <Check className="h-4 w-4"/> : <Upload className="h-4 w-4"/>}
                    {uploading ? t("common_saving") : receiptUrl ? t("game_fee_receipt_ok") : isArabic ? "ارفع إيصال الدفع" : "Upload payment receipt"}
                    <input className="sr-only" type="file" accept="image/*" disabled={uploading || busy} onChange={handleFile}/>
                  </label>
                </div>
              )}
            </section>
          )}
          {isPay && game.host_pays && <p className="rounded-lg border border-amber-200 bg-amber-50 p-2 text-xs text-amber-900">{t("games_host_cover_note")}</p>}
        </div>
        <div className="shrink-0 space-y-2 border-t border-white/10 bg-[#003c33] px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-5">
          <Button type="button" onClick={submit} disabled={!canSubmit}
            className="min-h-12 w-full rounded-full bg-[#e4e526] text-base font-bold text-[#003c33] hover:bg-[#eff053] active:scale-[.98] transition-[transform,background-color] duration-200 ease-[cubic-bezier(.2,.8,.2,1)] motion-reduce:transition-none disabled:opacity-50">
            {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin"/> : <Check className="mr-2 h-4 w-4"/>}
            {busy ? t("common_saving") : isFree ? t("games_free_join") : isRent ? t("games_rent_submit_button") : isPay ? t("games_share_pay_submit") : isArabic ? "تأكيد الحجز" : "Confirm booking"}
          </Button>
          {!isFree && <p className="text-center text-[11px] leading-snug text-[#c5ded7]">{payMethod==="wallet"?(isArabic?"الحجز هيتأكد بعد خصم المبلغ من المحفظة.":"Booking confirms after wallet debit."):(isArabic ? "الحجز قيد المراجعة بعد إرسال الإيصال." : "Booking is pending receipt review.")}</p>}
        </div>
      </DialogContent>
    </Dialog>
  );
}
