"use client";
import {useMemo,useRef,useState} from "react";
import {useQuery} from "@tanstack/react-query";
import {CheckCircle2,ChevronDown,Eye,RefreshCw,Search,XCircle} from "lucide-react";
import {toast} from "sonner";
import {Button} from "@/components/ui/button";
import {Dialog,DialogContent,DialogDescription,DialogTitle} from "@/components/ui/dialog";
import {applicationRequest} from "@/lib/cloudflare/application-client";
import {useI18n} from "@/lib/i18n";
type Payment={kind?:'rent'|'organizer'|'share';participantId:string;title:string|null;playerName:string|null;receiptKey:string|null;method:string|null;amountPiastres?:number;players?:number;reviewable:boolean;blocker?:string;requestedAt?:string|null;createdAt?:string;gameDate?:string;startTime?:string};
type History={id:string;game_id:string;title:string|null;player_name:string|null;amount_piastres:number;method:string|null;status:string;created_at:string|null;reviewed_at:string|null;payment_reference:string|null;kind:string;historical:number;has_receipt:number};
type Response={payments:Payment[];history?:History[];historyHasMore?:boolean};
const path="/api/cloudflare/account/match-review",field="w-full rounded-lg border bg-background px-3 py-2 text-sm";
const normalize=(x:string)=>x.trim().toLowerCase().replace(/[٠-٩]/g,d=>String(d.charCodeAt(0)-1632));
export function NativePaymentApprovals(){
 const {lang}=useI18n(),ar=lang==="ar",s=(a:string,e:string)=>ar?a:e;
 const q=useQuery({queryKey:["native-payment-approvals"],queryFn:()=>applicationRequest<Response>(path),refetchOnWindowFocus:true});
 const [search,setSearch]=useState(""),[expanded,setExpanded]=useState(false),[page,setPage]=useState(0),[busy,setBusy]=useState(false);
 const [receipt,setReceipt]=useState<Payment|null>(null),[receiptFailed,setReceiptFailed]=useState(false),[selected,setSelected]=useState<Payment|null>(null),[reason,setReason]=useState(""),[confirmed,setConfirmed]=useState(false);
 const money=(n:number)=>new Intl.NumberFormat(ar?"ar-EG":"en-EG",{style:"currency",currency:"EGP"}).format(n/100);
 const method=(m:string|null)=>m==="instapay"?"InstaPay":m==="e_wallet"?s("محفظة إلكترونية","E-wallet"):m==="kashier"?"Kashier":m==="wallet"?s("محفظة Playza","Playza wallet"):m==="cash"?s("كاش","Cash"):m??"—";
 const kind=(k?:string)=>k==="rent"?s("باقي إيجار الملعب","Court rent top-up"):k==="organizer"?s("دفع نشر الماتش","Organizer publication payment"):s("حجز ماتش","Match booking");
 const status=(v:string)=>v==="approved"?s("معتمد","Approved"):v==="rejected"?s("مرفوض","Rejected"):v==="pending"?s("قيد المراجعة","Pending"):s("غير مدفوع","Unpaid");
 const payments=q.data?.payments??[], needle=normalize(search);
 const visible=payments.filter(p=>!needle||normalize([p.title,p.playerName,p.participantId,p.amountPiastres==null?"":p.amountPiastres/100,method(p.method)].join(" ")).includes(needle));
 const history=useMemo(()=>(q.data?.history??[]).filter(x=>!needle||normalize([x.title,x.player_name,x.id,x.amount_piastres/100,x.method,x.status,x.payment_reference].join(" ")).includes(needle)),[q.data,needle]);
 const currentPage=Math.min(page,Math.max(0,Math.ceil(history.length/10)-1));
 const reviewLock=useRef(false);
 const chooseReject=(p:Payment)=>{setSelected(p);setReason("");setConfirmed(false)};
 const review=async(p:Payment,approval:boolean)=>{
  if(reviewLock.current||!p.reviewable||!p.receiptKey)return;
  if(approval&&(p.amountPiastres==null||!Number.isSafeInteger(p.amountPiastres)||p.amountPiastres<=0))return;
  if(!approval&&(!confirmed||!reason.trim()))return;
  reviewLock.current=true;setBusy(true);
  try{
   await applicationRequest(path,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(approval?
    {participantId:p.participantId,decision:"approved",receiptReview:true,confirmedPayment:true,confirmedAmountPiastres:p.amountPiastres}:
    {participantId:p.participantId,decision:"rejected",confirmedNoPayment:true,reason:reason.trim()})});
   setSelected(null);toast.success(approval?s("تم اعتماد الدفع.","Payment approved."):s("تم حفظ المراجعة.","Review saved."));await q.refetch();
  }catch(e){toast.error(s("لم يتم حفظ المراجعة. حاول تاني.","Review not saved. Please retry.")+" "+(e as Error).message)}
  finally{reviewLock.current=false;setBusy(false)}
 };
 const canSubmit=!!selected?.reviewable&&confirmed&&!!reason.trim();
 const receiptUrl=(p:Payment)=>"/api/cloudflare/account/match-receipt?key="+encodeURIComponent(p.receiptKey??"");
 return <div className="min-w-0 space-y-5">
 <section className="overflow-hidden rounded-lg border bg-card">
 <header className="flex flex-wrap items-center gap-3 border-b p-4 sm:px-5"><h2 className="me-auto flex items-center gap-2 font-bold">{s("بانتظار المراجعة","Awaiting review")} <span className="text-sm font-medium text-muted-foreground">{q.isSuccess?payments.length:"—"}</span></h2>
 <label className="relative order-last w-full sm:order-none sm:w-96"><Search className="absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden/><input type="search" aria-label={s("بحث بالاسم أو الحجز أو المبلغ","Search by name, booking or amount")} placeholder={s("الاسم أو الحجز أو المبلغ","Name, booking or amount")} className="min-h-11 w-full rounded-lg border bg-background ps-10 pe-3 text-sm" value={search} onChange={e=>{setSearch(e.target.value);setPage(0)}}/></label>
 <Button variant="outline" disabled={q.isFetching||busy} onClick={()=>void q.refetch()}><RefreshCw className={"me-2 size-4 "+(q.isFetching?"animate-spin":"")}/>{s("تحديث","Refresh")}</Button></header>
 {q.isPending?<p role="status" className="p-6 text-sm text-muted-foreground">{s("جاري تحميل المدفوعات...","Loading payments…")}</p>:q.isError?<div role="alert" className="space-y-3 p-6"><p>{s("تعذر تحميل المدفوعات. حاول مرة تانية.","Could not load payments. Please retry.")}</p><Button onClick={()=>void q.refetch()}>{s("حاول تاني","Retry")}</Button></div>:visible.length===0?<div role="status" className="flex flex-col items-center gap-3 p-8 text-sm text-muted-foreground"><CheckCircle2 className="size-7"/>{needle?s("مفيش نتائج مطابقة","No matching payments"):s("مفيش مدفوعات قيد المراجعة","No payments awaiting review")}</div>:<div className="divide-y">{visible.map(p=><article key={p.participantId} className="flex flex-wrap items-center justify-between gap-3 p-4">
 <div className="min-w-0 flex-1 space-y-1"><h3 className="font-semibold">{p.playerName??s("لاعب","Player")} · {p.title??s("ماتش","Game")}</h3><div className="text-xs text-muted-foreground">{kind(p.kind)} · {method(p.method)}{p.gameDate?" · "+p.gameDate:""}{p.startTime?" · "+p.startTime.slice(0,5):""}{p.players?" · "+p.players+" "+s("لاعب","player(s)"):""}</div><strong>{p.amountPiastres==null?s("المبلغ يحتاج مراجعة","Amount needs reconciliation"):money(p.amountPiastres)}</strong>{p.requestedAt&&<p className="text-sm text-amber-600">{s("العميل طلب الإلغاء","Cancellation requested")}</p>}
 {!p.reviewable&&<p role="status" className="text-xs text-amber-600">{s("محتاج مطابقة بيانات الدفع قبل المراجعة","Payment reconciliation required")} · {p.blocker}</p>}</div>
 {p.reviewable&&p.receiptKey&&<div className="flex flex-wrap gap-2"><Button size="sm" variant="outline" onClick={()=>{setReceiptFailed(false);setReceipt(p)}}><Eye className="me-1 size-4"/>{s("عرض الإيصال","View receipt")}</Button><Button disabled={busy} size="sm" title={s("اعتماد الإيصال والمبلغ الظاهر مباشرة","Approve this receipt and the displayed amount")} onClick={()=>void review(p,true)}><CheckCircle2 className="me-1 size-4"/>{s("اعتماد","Approve")}</Button><Button disabled={busy} size="sm" variant="outline" onClick={()=>chooseReject(p)}><XCircle className="me-1 size-4"/>{s("رفض","Reject")}</Button></div>}
 </article>)}</div>}
 </section>
 <section className="rounded-lg border bg-card"><button type="button" onClick={()=>setExpanded(v=>!v)} aria-expanded={expanded} className="flex w-full items-center justify-between gap-2 p-4 font-semibold text-start">{s("سجل المدفوعات","Payment history")}<ChevronDown className={"size-4 transition-transform "+(expanded?"rotate-180":"")}/></button>
 {expanded&&<div className="space-y-2 border-t p-4">{q.isError||!q.data?.history?<p role="status" className="text-sm text-muted-foreground">{s("سجل المدفوعات غير متاح حاليًا.","Payment history is currently unavailable.")}</p>:history.length===0?<p className="text-sm text-muted-foreground">{s("مفيش سجلات مطابقة.","No matching records.")}</p>:history.slice(currentPage*10,currentPage*10+10).map(h=><div key={h.id} className="flex flex-wrap items-center justify-between gap-3 border-b py-3 text-sm"><div><strong>{h.player_name??"—"} · {h.title??s("ماتش","Game")}</strong><p className="text-xs text-muted-foreground">{kind(h.kind)} · {method(h.method)} · {h.created_at?.slice(0,10)}{h.historical?" · "+s("سجل سابق للقراءة فقط","Historical, read-only"):""}</p>{h.payment_reference&&<p className="text-xs">{s("مرجع الدفع","Payment reference")}: {h.payment_reference}</p>}</div><div className="text-end"><strong>{money(h.amount_piastres)}</strong><p className="text-xs text-muted-foreground">{status(h.status)}</p>{h.has_receipt===1&&h.historical===1&&h.kind!=="rent"&&<a className="text-xs underline" href={"/api/platform-admin/participant-receipt?file=1&participantId="+encodeURIComponent(h.id)} target="_blank" rel="noreferrer">{s("عرض الإيصال المحفوظ","View saved receipt")}</a>}</div></div>)}
 {history.length>10&&<nav className="flex items-center justify-between gap-3" aria-label={s("صفحات السجل","History pages")}><Button variant="outline" size="sm" disabled={currentPage===0} onClick={()=>setPage(currentPage-1)}>{s("السابق","Previous")}</Button><span className="text-xs">{currentPage+1} / {Math.ceil(history.length/10)}</span><Button variant="outline" size="sm" disabled={(currentPage+1)*10>=history.length} onClick={()=>setPage(currentPage+1)}>{s("التالي","Next")}</Button></nav>}
 {q.data?.historyHasMore&&<p className="text-xs text-muted-foreground">{s("يتم عرض أحدث ٢٠٠ سجل.","Showing the most recent 200 records.")}</p>}</div>}</section>
 <Dialog open={!!receipt} onOpenChange={open=>!open&&setReceipt(null)}><DialogContent className="max-w-3xl"><DialogTitle>{s("إيصال الدفع","Payment receipt")}</DialogTitle><DialogDescription>{receipt?.playerName} · {receipt?.title}</DialogDescription>{receipt&&<>{receiptFailed?<p role="alert" className="text-sm text-destructive">{s("تعذر عرض الإيصال. جرب فتحه بالحجم الكامل.","Receipt preview unavailable. Try opening the full-size receipt.")}</p>:<img src={receiptUrl(receipt)} alt={s("إيصال التحويل","Transfer receipt")} className="max-h-[65vh] w-full object-contain" onError={()=>setReceiptFailed(true)}/>}<Button asChild variant="outline"><a href={receiptUrl(receipt)} target="_blank" rel="noreferrer">{s("فتح الإيصال بالحجم الكامل","Open full-size receipt")}</a></Button></>}</DialogContent></Dialog>
 <Dialog open={!!selected} onOpenChange={open=>!open&&!busy&&setSelected(null)}><DialogContent><DialogTitle>{s("رفض دفعة","Reject payment")}</DialogTitle><DialogDescription>{selected?.playerName} · {selected?.title} · {selected?.amountPiastres!=null?money(selected.amountPiastres):""}</DialogDescription><form className="space-y-3" onSubmit={e=>{e.preventDefault();if(selected&&canSubmit)void review(selected,false)}}>
 <label className="block text-sm">{s("سبب الرفض","Rejection reason")}<textarea className={field} required maxLength={500} value={reason} onChange={e=>setReason(e.target.value)}/></label>
 <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>{s("تأكدت إن مفيش أي مبلغ وصل؛ مفيش استرداد مطلوب.","I verified no funds were received; no refund is due.")}</label>
 <div className="flex gap-2"><Button type="submit" disabled={!canSubmit||busy}>{s("تأكيد","Confirm")}</Button><Button type="button" variant="outline" disabled={busy} onClick={()=>setSelected(null)}>{s("إلغاء","Cancel")}</Button></div></form></DialogContent></Dialog>
 </div>;
}
