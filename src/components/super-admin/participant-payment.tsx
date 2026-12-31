"use client";

import {useCloudflareApplication} from "@/lib/cloudflare/application-client";
import { useState } from "react";
import { Receipt } from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useReviewParticipantShare } from "@/lib/queries";
import { useI18n } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";

export function ParticipantPayment({ participantId, name, receiptPath, status, compact = false }: {
  participantId: string; name: string; receiptPath: string | null; status: string; compact?: boolean;
}) {
  const cloudflare=useCloudflareApplication();
  const { t, lang } = useI18n();
  const ar = lang === "ar";
  const [expanded, setExpanded] = useState(false);
  const [imageFailed, setImageFailed] = useState(false);
  const review = useReviewParticipantShare();
  const cache = useQueryClient();
  const receipt = useQuery({
    queryKey: ["admin-participant-receipt", participantId, receiptPath],
    enabled: !!receiptPath,
    staleTime: 0,
    retry: false,
    queryFn: async () => {
      const response = await fetch(`/api/platform-admin/participant-receipt?participantId=${encodeURIComponent(participantId)}`, { cache: "no-store" });
      const data = await response.json().catch(() => ({})) as { url?: string; error?: string };
      if (!response.ok || !data.url) throw new Error(data.error ?? (ar ? "تعذر فتح الإيصال" : "Could not load receipt"));
      setImageFailed(false);
      return data.url;
    },
  });
  const label = ar ? "عرض إيصال الدفع" : "View payment receipt";
  return <div className={compact ? "flex shrink-0 items-center" : "flex flex-wrap items-center gap-2"}>
    {!receiptPath ? (compact ? null : <span className="text-xs text-muted-foreground">{ar ? "مفيش إيصال" : "No receipt"}</span>) :
      receipt.isError ? (compact ? <Button size="sm" variant="outline" className="h-8 w-8 p-0" title={ar ? "إعادة تحميل الإيصال" : "Retry receipt"} onClick={() => void receipt.refetch()}><Receipt className="h-4 w-4" /></Button> : <div className="flex max-w-64 flex-col gap-1"><Button size="sm" variant="outline" disabled={receipt.isFetching} onClick={() => void receipt.refetch()}>{receipt.isFetching ? (ar ? "جارٍ المحاولة…" : "Retrying…") : (ar ? "إعادة تحميل الإيصال" : "Retry receipt")}</Button><span role="alert" className="text-xs text-error-ink">{receipt.error instanceof Error ? receipt.error.message : (ar ? "فشل تحميل الإيصال" : "Receipt could not be loaded")}</span></div>) :
      !receipt.data ? (compact ? <Receipt aria-label={ar ? "جارٍ تحميل الإيصال" : "Loading receipt"} className="h-4 w-4 animate-pulse text-muted-foreground" /> : <span role="status" className="text-xs text-muted-foreground">{ar ? "جارٍ تحميل الإيصال…" : "Loading receipt…"}</span>) :
      <Button variant="outline" className={compact ? "h-8 w-8 shrink-0 p-0" : "h-auto p-1"} aria-label={`${label}: ${name}`} onClick={() => setExpanded(true)}>
        {compact ? <Receipt className="h-4 w-4" /> : imageFailed ? label : <>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={receipt.data} alt={label} className="h-16 w-16 rounded object-contain" onError={() => setImageFailed(true)} />
        </>}
      </Button>}
    {status === "pending" && receiptPath && <Button size="sm" disabled={review.isPending} onClick={async () => {
      if(cloudflare){window.location.assign("/admin?tab=Approvals");return;}
      try {
        await review.mutateAsync({ participantId, approve: true });
        await cache.invalidateQueries({ queryKey: ["platform-records"] });
        toast.success(t("super_admin_fee_approved"));
      } catch (error) {
        toast.error(error && typeof error === "object" && "message" in error ? String(error.message) : t("common_error"));
      }
    }}>{review.isPending ? (ar ? "جارٍ الاعتماد…" : "Approving…") : (ar ? "اعتماد الدفع" : "Approve payment")}</Button>}
    <Dialog open={expanded} onOpenChange={setExpanded}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader><DialogTitle>{label}</DialogTitle><DialogDescription>{name}</DialogDescription></DialogHeader>
        {receipt.data && <>
          {!imageFailed && <>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={receipt.data} alt={`${label}: ${name}`} className="max-h-[70vh] w-full object-contain" onError={() => setImageFailed(true)} />
          </>}
          <a className="text-sm text-foreground hover:underline underline-offset-4 underline" href={receipt.data} target="_blank" rel="noopener noreferrer">{ar ? "فتح الإيصال بالحجم الكامل" : "Open full-size receipt"}</a>
        </>}
      </DialogContent>
    </Dialog>
  </div>;
}
