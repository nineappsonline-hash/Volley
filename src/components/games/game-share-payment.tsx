"use client";

import { type CardPaymentTarget } from "@/components/payments/kashier-button";
import { useId, useState } from "react";
import { toast } from "sonner";
import { ArrowUpRight, Check, Copy, Loader2, Link as LinkIcon, RotateCw, ShieldCheck, Upload, Wallet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { E_WALLET_NUMBER, INSTAPAY_LINK } from "@/lib/constants";
import { createClient } from "@/lib/supabase/client";
import { uploadNativeMatchReceipt, type ReceiptUploadProgress } from "@/lib/cloudflare/match-receipt-client";
import { useCloudflareApplication } from "@/lib/cloudflare/application-client";

type PayMethod = "instapay" | "e_wallet";
const PAY_METHODS: { value: PayMethod; icon: typeof Wallet }[] = [
  { value: "instapay", icon: LinkIcon },
  { value: "e_wallet", icon: Wallet },
];

/** One amount, two transfer methods, and a private receipt for manual review. */
export function GameSharePayment({
  amount, label, submitting, onPay, note, submitLabel, secondaryAction,
}: {
  amount: number;
  label: string;
  submitting: boolean;
  onPay: (payMethod: PayMethod, payReceiptUrl: string) => void;
  note?: string;
  submitLabel?: string;
  cardTarget?: CardPaymentTarget;
  secondaryAction?: { label: string; onClick: () => void };
}) {
  const { t, lang } = useI18n();
  const ar = lang === "ar";
  const cloudflare = useCloudflareApplication();
  const receiptInputId = useId();
  const receiptStatusId = useId();
  const [payMethod, setPayMethod] = useState<PayMethod | null>(null);
  const [receiptUrl, setReceiptUrl] = useState("");
  const [receiptName, setReceiptName] = useState("");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [progress, setProgress] = useState<ReceiptUploadProgress | null>(null);
  const [uploadFailed, setUploadFailed] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const [copyFallback, setCopyFallback] = useState(false);
  const uploading = progress !== null;
  const busy = uploading || submitting;
  const amountLabel = new Intl.NumberFormat(ar ? "ar-EG-u-nu-latn" : "en-EG", {
    style: "currency", currency: "EGP", minimumFractionDigits: 0, maximumFractionDigits: 2,
  }).format(amount);

  const uploadReceipt = async (file: File) => {
    if (busy) return;
    setSelectedFile(file);
    setUploadFailed(false);
    setProgress({ phase: "preparing" });
    try {
      let key: string;
      if (cloudflare) {
        key = await uploadNativeMatchReceipt(file, "/api/cloudflare/account/match-receipt", setProgress);
      } else {
        const supabase = createClient();
        const { data: { user } } = await supabase.auth.getUser();
        if (!user) throw new Error("not signed in");
        const ext = file.name.split(".").pop()?.toLowerCase() || "jpg";
        key = `${user.id}/${Date.now()}.${ext}`;
        setProgress({ phase: "uploading" });
        const { error } = await supabase.storage.from("game-fee-receipts").upload(key, file, {
          cacheControl: "3600", contentType: file.type,
        });
        if (error) throw error;
      }
      setReceiptUrl(key);
      setReceiptName(file.name);
      setSelectedFile(null);
      toast.success(t("game_fee_receipt_ok"));
    } catch {
      // Retain the selected image for retry and any earlier uploaded receipt.
      // A failed replacement never silently submits the previous receipt.
      setUploadFailed(true);
      toast.error(t("game_fee_receipt_fail"));
    } finally {
      setProgress(null);
    }
  };

  const handleFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (file) void uploadReceipt(file);
  };

  const copy = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopyFallback(false);
      setCopied(key);
      setTimeout(() => setCopied(current => current === key ? null : current), 1500);
    } catch {
      setCopyFallback(true);
      toast.error(ar ? "انسخ بيانات التحويل من الحقل." : "Copy the transfer details from the field.");
    }
  };

  const progressLabel = progress?.phase === "preparing" ? (ar ? "جاري تجهيز الصورة…" : "Preparing image…")
    : progress?.phase === "processing" ? (ar ? "جاري حفظ الإيصال…" : "Saving receipt…")
    : ar ? "جاري رفع الإيصال…" : "Uploading receipt…";
  const ready = !!payMethod && !!receiptUrl && !busy && !uploadFailed;
  const reviewLabel = submitLabel?.replace("{amount}", amountLabel) ?? (ar ? "إرسال الإيصال للمراجعة" : "Submit receipt for review");
  const copyLabel = copied === payMethod ? t("checkout_copied") : t("checkout_copy");

  return (
    <div className="min-w-0 space-y-3.5">
      <div className="flex min-w-0 items-center justify-between gap-3 rounded-xl border border-secondary/15 bg-muted/40 px-4 py-3">
        <p className="min-w-0 text-sm font-medium text-muted-foreground">{label}</p>
        <span className="shrink-0 text-2xl font-extrabold tabular-nums leading-none text-foreground">{amountLabel}</span>
      </div>

      {note && <p className="text-sm leading-snug text-muted-foreground">{note}</p>}

      <div className="space-y-2">
        <p className="text-sm font-semibold text-foreground">{ar ? "طريقة الدفع" : "Payment method"}</p>
        <div role="group" aria-label={ar ? "طريقة الدفع" : "Payment method"} className="grid grid-cols-2 gap-2">
          {PAY_METHODS.map(({ value, icon: Icon }) => {
            const selected = payMethod === value;
            return (
              <button key={value} type="button" aria-pressed={selected} disabled={busy}
                onClick={() => {setPayMethod(value);setCopied(null);setCopyFallback(false);}}
                className={cn("relative flex min-h-11 min-w-0 items-center justify-center gap-1.5 rounded-lg border px-2 py-2 text-base font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:opacity-60",
                  selected ? "border-secondary bg-accent/70 text-foreground ring-1 ring-secondary/20" : "border-border bg-card text-muted-foreground hover:border-secondary/50")}>
                <Icon aria-hidden className="size-4 shrink-0 text-foreground" />
                <span className="min-w-0">{t(`game_fee_method_${value}`)}</span>
                {selected && <Check aria-hidden className="size-3.5 shrink-0 text-foreground" />}
              </button>
            );
          })}
        </div>
        {payMethod === "instapay" && (
          <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 rounded-lg bg-muted/50 p-2">
            <Button asChild variant="outline" className="min-h-11 min-w-0 whitespace-normal border-border px-2 text-base text-foreground">
              <a href={INSTAPAY_LINK} target="_blank" rel="noopener noreferrer" aria-label={ar ? "فتح إنستاباي للتحويل" : "Open InstaPay to make the transfer"}>
                {ar ? "افتح إنستاباي" : "Open InstaPay"} <ArrowUpRight aria-hidden className="size-4 shrink-0" />
              </a>
            </Button>
            <Button type="button" variant="ghost" className="min-h-11 gap-1 px-2 text-base" onClick={() => void copy("instapay", INSTAPAY_LINK)} aria-label={ar ? "نسخ رابط إنستاباي" : "Copy InstaPay link"}>
              {copied === "instapay" ? <Check aria-hidden /> : <Copy aria-hidden />} {copyLabel}
            </Button>
            {copyFallback && <input className="col-span-2 min-w-0 rounded border bg-card p-2 text-sm" dir="ltr" readOnly aria-label={t("checkout_instapay_link")} value={INSTAPAY_LINK} onFocus={e=>e.target.select()} />}
          </div>
        )}
        {payMethod === "e_wallet" && (
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/50 p-2">
            <div className="min-w-0 flex-1 ps-1">
              <p className="text-sm text-muted-foreground">{t("checkout_e_wallet_number")}</p>
              <p className="text-base font-bold tabular-nums text-foreground" dir="ltr">{E_WALLET_NUMBER}</p>
            </div>
            <Button type="button" variant="ghost" className="min-h-11 gap-1 px-2 text-base" onClick={() => void copy("e_wallet", E_WALLET_NUMBER)} aria-label={ar ? "نسخ رقم المحفظة" : "Copy wallet number"}>
              {copied === "e_wallet" ? <Check aria-hidden /> : <Copy aria-hidden />} {copyLabel}
            </Button>
            {copyFallback && <input className="w-full min-w-0 rounded border bg-card p-2 text-sm" dir="ltr" value={E_WALLET_NUMBER} readOnly aria-label={t("checkout_e_wallet_number")} onFocus={e=>e.target.select()} />}
          </div>
        )}
      </div>

      {payMethod && (
        <div className="space-y-2">
          <p className="text-sm font-semibold text-foreground">{ar ? "إيصال التحويل" : "Transfer receipt"} <span className="font-normal text-muted-foreground">· {ar ? "مطلوب" : "Required"}</span></p>
          <label htmlFor={receiptInputId} className={cn(
            "relative flex min-h-[52px] cursor-pointer items-center gap-2.5 rounded-xl border border-dashed bg-card px-3 py-2.5 transition-colors focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2",
            uploading ? "cursor-wait border-secondary/40" : uploadFailed ? "border-destructive/80" : receiptUrl ? "border-secondary/35 bg-accent/50" : "border-border hover:border-secondary/60",
            submitting && "pointer-events-none opacity-60",
          )}>
            {uploading ? <Loader2 aria-hidden className="size-5 shrink-0 animate-spin text-foreground motion-reduce:animate-none" />
              : receiptUrl&&!uploadFailed ? <Check aria-hidden className="size-5 shrink-0 text-success-ink" />
              : <Upload aria-hidden className="size-5 shrink-0 text-foreground" />}
            <span className="min-w-0 flex-1 text-base font-semibold">
              {uploading ? progressLabel : uploadFailed ? (ar ? "اختار صورة تانية" : "Choose another image") : receiptUrl ? t("game_fee_receipt_ok") : (ar ? "اضغط لاختيار صورة التحويل" : "Choose transfer screenshot")}
              {receiptUrl&&!uploadFailed&&!uploading && <span className="block truncate text-sm font-normal text-muted-foreground" title={receiptName}>{receiptName}</span>}
            </span>
            {receiptUrl&&!uploadFailed&&!uploading && <span className="shrink-0 text-base font-semibold text-foreground">{ar ? "تغيير" : "Replace"}</span>}
            <input id={receiptInputId} type="file" accept="image/*" className="sr-only" onChange={handleFile}
              disabled={busy} aria-label={ar ? "اختيار صورة إيصال التحويل" : "Choose transfer receipt image"} aria-describedby={receiptStatusId} />
          </label>
          {uploading && <div className="space-y-1" aria-live="polite">
            <progress className="h-1.5 w-full accent-secondary" max={100} value={progress.phase === "uploading" ? progress.percent : progress.phase === "processing" ? 100 : undefined}
              aria-label={progressLabel} />
            {progress.phase === "uploading" && progress.percent !== undefined && <p className="text-end text-sm tabular-nums text-muted-foreground">{progress.percent}%</p>}
          </div>}
          <div id={receiptStatusId} role={uploadFailed ? "alert" : "status"} className={uploadFailed ? "text-sm text-destructive" : "sr-only"}>
            {uploadFailed ? (ar ? "الصورة ما اترفعتش. جرّب رفعها تاني من غير ما تعيد التحويل." : "Upload failed. Retry the image without sending another transfer.") : uploading ? progressLabel : receiptUrl ? t("game_fee_receipt_ok") : ""}
          </div>
          {uploadFailed && <div className="flex flex-wrap items-center gap-2">
            {selectedFile && <Button type="button" variant="outline" className="min-h-11" disabled={busy} onClick={() => void uploadReceipt(selectedFile)}><RotateCw aria-hidden />{ar ? "إعادة الرفع" : "Retry upload"}</Button>}
            {receiptUrl && <Button type="button" variant="ghost" className="min-h-11" disabled={busy} onClick={()=>{setUploadFailed(false);setSelectedFile(null);}}>{ar ? "استخدم الإيصال السابق" : "Use previous receipt"}</Button>}
          </div>}
        </div>
      )}

      <div className="flex items-start gap-2 text-sm leading-snug text-muted-foreground">
        <ShieldCheck aria-hidden className="mt-0.5 size-4 shrink-0 text-foreground" />
        <p>{ar ? "لو حجز الملعب ما اكتملش، هنرد المبلغ في نفس اليوم بنفس طريقة الدفع." : "If the court booking isn't completed, your payment is refunded the same day via the original method."}</p>
      </div>

      <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
        <Button type="button" className="min-h-11 flex-1 whitespace-normal px-3 text-base font-semibold" disabled={!ready}
          onClick={() => { if (payMethod && receiptUrl && ready) onPay(payMethod, receiptUrl); }}>
          {submitting ? <Loader2 aria-hidden className="size-4 animate-spin motion-reduce:animate-none" /> : <Check aria-hidden className="size-4" />}
          {submitting ? (ar ? "جاري إرسال الإيصال…" : "Submitting receipt…") : reviewLabel}
        </Button>
        {secondaryAction && <Button type="button" variant="ghost" className="min-h-11 shrink-0 px-2 text-base text-muted-foreground" disabled={busy} onClick={secondaryAction.onClick}>{secondaryAction.label}</Button>}
      </div>
    </div>
  );
}
