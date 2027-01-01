"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useI18n } from "@/lib/i18n";
import { applicationRequest, useCloudflareApplication } from "@/lib/cloudflare/application-client";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Clock3, Wallet, ArrowLeftRight, CheckCircle2, FileImage, XCircle } from "lucide-react";
import { toast } from "sonner";

type Resolution='wallet'|'external';
type Destination='instapay'|'e_wallet';
type State='pending'|'approved'|'completed'|'rejected';
export type RefundCandidate={participantId:string; gameId:string; title:string; gameDate:string; startTime:string; totalPiastres:number; method:string; requestedAt:string|null; cutoffAt:string; canRequest:boolean; requestResolution?:Resolution|null;requestStatus?:State|null};
type RefundRequest={participantId:string;gameId:string;title:string;gameDate:string|null;startTime:string|null;requestedAt:string;cutoffAt:string|null;status:State;resolution:Resolution|null;destinationKind:Destination|null;destinationNumber:string|null;totalPiastres:number|null;method:string|null;reviewedAt:string|null;completedAt:string|null;rejectionReason:string|null;hasProof:boolean;payerName?:string;legacy?:boolean;ownedByMe?:boolean;proofUploaded?:boolean;verifiedPaymentReference?:string|null;blocker?:string};
type List={requests:RefundRequest[]};
const API='/api/cloudflare/account/';
const sectionClass='space-y-4 rounded-2xl border border-border bg-card p-4 sm:p-5';
const inputClass='w-full rounded-lg border border-border bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary';
const post=(data:unknown)=>({method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
const tellChanged=()=>window.dispatchEvent(new Event('playza-refund-changed'));
const proofUrl=(id:string,download=false)=>API+'refund-proof?participantId='+encodeURIComponent(id)+(download?'&download=1':'');
const formatMoney=(value:number,ar:boolean)=>new Intl.NumberFormat(ar?'ar-EG':'en-EG',{style:'currency',currency:'EGP',maximumFractionDigits:2}).format(value/100);
function formatTime(value:string,ar:boolean){
 try{return new Intl.DateTimeFormat(ar?'ar-EG':'en-GB',{timeZone:'Africa/Cairo',dateStyle:'medium',timeStyle:'short'}).format(new Date(value));}catch{return value;}
}
const errorLabel=(error:unknown,ar:boolean)=>{
 const code=(error as {code?:string})?.code;
 const labels:Record<string,[string,string]>={CONTACT_ADMIN:['انتهى وقت طلب الاسترداد (آخر 30 دقيقة). تواصل مع الإدارة.','Refund requests close 30 minutes before kickoff. Contact support.'],INVALID_REFUND_DESTINATION:['اكتب رقم موبايل مصري صحيح (11 رقم).','Enter a valid 11-digit Egyptian mobile number.'],WALLET_REFUND_ONLY:['الماتش ده مدفوع من محفظتك، والاسترداد لنفس المحفظة فقط.','Wallet-funded bookings can only be returned to the wallet.'],REFUND_REQUEST_EXISTS:['فيه طلب استرداد مسجّل للحجز ده بالفعل.','A refund request already exists for this booking.'],REFUND_ALREADY_REVIEWED:['تمت مراجعة الطلب بالفعل. حدّث الصفحة.','This request has already been reviewed. Refresh.'],PAYMENT_REFERENCE_REQUIRED:['مطلوب المرجع الحقيقي للتحويل الأصلي.','The actual original transfer reference is required.'],PAYMENT_REFERENCE_MISMATCH:['مرجع الدفع لا يطابق عملية الدفع المتحقّق منها.','The reference does not match the verified payment.'],OWNER_PAYOUT_RECONCILIATION_REQUIRED:['مستحقات الملعب تحتاج تسوية قبل الاسترداد.','Owner payout must be reconciled before refunding.'],EXTERNAL_REFUND_CLAIM_REQUIRED:['الاسترداد غير محجوز لحسابك أو المرجع غير صحيح. لا تحول مبلغًا آخر.','This transfer is not reserved to you or the reference is invalid. Do not send another transfer.'],REFUND_CONFLICT:['تعذّر حفظ العملية. راجع السجل وحدّث الصفحة قبل أي تحويل آخر.','Unable to save. Check transaction history and refresh before sending another transfer.'],REFUND_PROOF_EXISTS:['الصورة مرفقة بالفعل. حدّث الصفحة.','A proof image is already attached. Refresh.'],IMAGE_REQUIRED:['ارفع صورة PNG أو JPG أو WebP فقط.','Upload a PNG, JPG or WebP image.'],BODY_TOO_LARGE:['الصورة أكبر من 5 ميجابايت.','The image is larger than 5 MB.'],RECEIPT_PROVENANCE_REQUIRED:['الدفع القديم يحتاج تحقق يدوي قبل الاسترداد.','Historical payment needs reconciliation before refunding.'],AMBIGUOUS_RECEIPT:['الإيصال مرتبط بأكتر من حجز. راجع الدفع.','Receipt matches more than one booking. Reconcile the payment.']};
 const message=code?labels[code]:null;return message?.[ar?0:1]??(ar?'الطلب لم يكتمل. حدّث الصفحة وراجع البيانات.':'The request could not be completed. Refresh and check details.');
};
const methodText=(r:RefundRequest,ar:boolean)=>r.resolution==='wallet'?(ar?'محفظة Playza':'Playza wallet'):r.destinationKind==='instapay'?'InstaPay':r.destinationKind==='e_wallet'?(ar?'محفظة إلكترونية':'Mobile wallet'):(ar?'طلب قديم بدون طريقة محددة':'Legacy request — destination not selected');
const statusText=(status:State,ar:boolean)=>({pending:ar?'قيد المراجعة':'Under review',approved:ar?'في انتظار التحويل':'Awaiting transfer',completed:ar?'تم الاسترداد':'Refund completed',rejected:ar?'تم الرفض':'Declined'}[status]);
function Status({status,ar}:{status:State;ar:boolean}){
 const color=status==='completed'?'border-positive-300 bg-positive-50 text-success-ink':status==='rejected'?'border-negative-300 bg-negative-50 text-error-ink':'border-amber-300 bg-amber-50 text-amber-900';
 return <span className={'inline-flex items-center gap-1 whitespace-nowrap rounded-lg border px-2 py-1 text-xs font-bold '+color}>{status==='completed'?<CheckCircle2 className="h-3.5 w-3.5"/>:status==='rejected'?<XCircle className="h-3.5 w-3.5"/>:<Clock3 className="h-3.5 w-3.5"/>}{statusText(status,ar)}</span>;
}
export function RefundRequestButton({participantId,candidate,gameId,className,publicDetails=false}:{participantId?:string;candidate?:RefundCandidate;gameId?:string;className?:string;publicDetails?:boolean}){
 const {lang}=useI18n(),ar=lang==='ar',enabled=useCloudflareApplication();
 const [booking,setBooking]=useState<RefundCandidate|null>(candidate??null),[current,setCurrent]=useState<RefundRequest|null>(null),[open,setOpen]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[resolution,setResolution]=useState<Resolution>('wallet'),[kind,setKind]=useState<Destination>('instapay'),[number,setNumber]=useState('');
 const busyRef=useRef(false);
 const id=participantId??candidate?.participantId;
 const fetchOwn=async()=>{
  const [w,q]=await Promise.all([applicationRequest<{bookings:RefundCandidate[]}>(API+'wallet'),applicationRequest<List>(API+'refund-requests')]);
  const wanted=w.bookings.find(x=>id?x.participantId===id:x.gameId===gameId)??null;
  const existing=q.requests.find(x=>id?x.participantId===id:x.gameId===gameId)??null;
  setBooking(wanted);setCurrent(existing);return {wanted,existing};
 };
 useEffect(()=>{if(!enabled)return;if(candidate)setBooking(candidate);if(publicDetails)void fetchOwn().catch(()=>{});},[enabled,publicDetails,id,gameId,candidate]);
 const start=async()=>{
  setOpen(true);setError('');setBusy(true);
  try{const {wanted,existing}=await fetchOwn();if(!wanted&&!existing)setError(ar?'الحجز مش مؤهل للاسترداد دلوقتي. تواصل مع الإدارة.':'The booking is not eligible for refund right now. Contact support.');}
  catch(e){setError(errorLabel(e,ar));}finally{setBusy(false);}
 };
 const submit=async()=>{
  if(!booking||busyRef.current||current?.resolution||!booking.canRequest)return;
  if(resolution==='external'&&!/^01[0125][0-9]{8}$/.test(number.trim())){setError(errorLabel({code:'INVALID_REFUND_DESTINATION'},ar));return;}
  busyRef.current=true;setBusy(true);setError('');
  try{await applicationRequest(API+'wallet-cancel-request',post({participantId:booking.participantId,resolution,...(resolution==='external'?{destinationKind:kind,destinationNumber:number.trim()}:{})}));await fetchOwn();tellChanged();toast.success(ar?'تم إرسال طلب الاسترداد.':'Refund request sent.');}
  catch(e){setError(errorLabel(e,ar));}finally{busyRef.current=false;setBusy(false);}
 };
 if(!enabled||publicDetails&&!booking&&!current)return null;
 const existing=!!current?.resolution||current?.status==='completed';
 const cutoffPassed=!!booking&&!booking.canRequest&&!existing&&!booking.requestResolution;
 return <>
 <Button type="button" variant="outline" size="sm" className={className??'w-full gap-2'} disabled={cutoffPassed} onClick={()=>void start()}><Wallet className="h-4 w-4"/>{(existing||booking?.requestResolution)?(ar?'متابعة طلب الاسترداد':'Track refund'):cutoffPassed?(ar?'انتهى وقت طلب الاسترداد':'Refund window closed'):(ar?'طلب استرداد':'Request refund')}</Button>
 <Dialog open={open} onOpenChange={v=>{if(!busyRef.current)setOpen(v);}}>
 <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md" dir={ar?'rtl':'ltr'}>
 <DialogHeader><DialogTitle>{ar?'تفاصيل الاسترداد':'Refund details'}</DialogTitle><DialogDescription>{ar?'اختار طريقة الاسترداد المناسبة ليك.':'Choose how you would like your refund.'}</DialogDescription></DialogHeader>
 {busy&&!booking&&!current?<p role="status">{ar?'جارٍ التحميل...':'Loading…'}</p>:null}
 {existing&&current?<RefundStatusCard row={current} ar={ar}/>:null}
 {booking&&!existing?<form className="space-y-4" onSubmit={e=>{e.preventDefault();void submit();}}>
 <div className="rounded-xl bg-emerald-950 p-4 text-white"><p className="text-xs text-emerald-100">{ar?'المبلغ المدفوع':'Paid amount'}</p><div className="mt-1 flex items-baseline justify-between gap-3"><strong className="text-2xl text-lime-300">{formatMoney(booking.totalPiastres,ar)}</strong><span className="text-xs text-emerald-100">{booking.title}</span></div><div className="mt-3 flex items-center gap-2 text-xs text-emerald-100"><Clock3 className="h-4 w-4"/>{ar?'آخر موعد للطلب':'Request deadline'}: {formatTime(booking.cutoffAt,ar)}</div></div>
 {booking.canRequest?<><fieldset className="space-y-2"><legend className="mb-2 font-bold">{ar?'ترجع فلوسك إزاي؟':'How should we refund you?'}</legend>
 <label className={'flex cursor-pointer items-center gap-3 rounded-xl border p-3 '+(resolution==='wallet'?'border-primary ring-1 ring-primary':'border-border')}><Wallet className="h-5 w-5"/><span className="min-w-0 flex-1"><strong className="block">{ar?'محفظتي على Playza':'My Playza wallet'}</strong><small className="block text-muted-foreground">{ar?'استخدم الرصيد لحجز ماتش تاني':'Use the credit for a future match'}</small></span><input type="radio" name="refundResolution" checked={resolution==='wallet'} onChange={()=>setResolution('wallet')}/></label>
 {booking.method!=='wallet'?<label className={'flex cursor-pointer items-center gap-3 rounded-xl border p-3 '+(resolution==='external'?'border-primary ring-1 ring-primary':'border-border')}><ArrowLeftRight className="h-5 w-5"/><span className="min-w-0 flex-1"><strong className="block">{ar?'تحويل الفلوس لرقمي':'Transfer to my mobile'}</strong><small className="block text-muted-foreground">{ar?'InstaPay أو محفظة إلكترونية':'InstaPay or mobile wallet'}</small></span><input type="radio" name="refundResolution" checked={resolution==='external'} onChange={()=>setResolution('external')}/></label>:<p className="text-xs text-muted-foreground">{ar?'الحجز المدفوع من محفظة Playza بيرجع للمحفظة فقط.':'Wallet-funded bookings must return to the wallet.'}</p>}</fieldset>
 {resolution==='external'&&<fieldset className="space-y-2"><legend className="font-semibold">{ar?'طريقة التحويل':'Transfer method'}</legend><div className="grid grid-cols-2 gap-2"><label className={'flex cursor-pointer items-center justify-between gap-2 rounded-lg border p-3 text-sm '+(kind==='instapay'?'border-primary':'border-border')}>InstaPay<input type="radio" name="refundMethod" checked={kind==='instapay'} onChange={()=>setKind('instapay')}/></label><label className={'flex cursor-pointer items-center justify-between gap-2 rounded-lg border p-3 text-sm '+(kind==='e_wallet'?'border-primary':'border-border')}>{ar?'محفظة إلكترونية':'Mobile wallet'}<input type="radio" name="refundMethod" checked={kind==='e_wallet'} onChange={()=>setKind('e_wallet')}/></label></div><label className="block text-sm font-semibold">{ar?'رقم الموبايل المرتبط بالحساب':'Mobile number linked to the account'}<input className={inputClass} type="tel" inputMode="tel" dir="ltr" required maxLength={11} placeholder="01XXXXXXXXX" value={number} onChange={e=>setNumber(e.target.value.replace(/[^0-9]/g,''))}/></label></fieldset>}
 <p className="rounded-lg border border-border p-3 text-xs leading-6 text-muted-foreground">{ar?'حجزك هيفضل قائم لحد موافقة الإدارة. بعد الموافقة هيتلغى الحجز ويبدأ الاسترداد.':'Your booking stays reserved until approval. After approval it is cancelled and your refund begins.'}</p>
 <Button type="submit" className="w-full" disabled={busy}>{busy?(ar?'جارٍ الإرسال...':'Sending…'):(ar?'إرسال طلب استرداد':'Send refund request')}</Button></>:<p role="status" className="text-sm font-semibold">{ar?'انتهى وقت طلب الاسترداد. آخر موعد هو قبل الماتش بـ30 دقيقة.':'The deadline was 30 minutes before kickoff.'}</p>}</form>:null}
 {error&&<p role="alert" className="rounded-lg border border-negative-300 p-3 text-sm text-error-ink">{error}</p>}
 </DialogContent></Dialog>
 </>;
}

function RefundStatusCard({row,ar}:{row:RefundRequest;ar:boolean}){
 const completed=row.status==='completed';
 return <article className="space-y-3 rounded-xl border border-border bg-background p-3 sm:p-4">
 <div className="flex flex-wrap items-start justify-between gap-2"><div className="min-w-0"><h3 className="font-bold">{row.title}</h3><p className="text-xs text-muted-foreground">{formatTime(row.requestedAt,ar)}</p></div><Status status={row.status} ar={ar}/></div>
 <div className="flex flex-wrap items-center justify-between gap-2"><span className="text-sm">{methodText(row,ar)}</span>{row.totalPiastres!=null&&<strong className="text-lg">{formatMoney(row.totalPiastres,ar)}</strong>}</div>
 {row.destinationNumber&&<p className="text-xs text-muted-foreground">{ar?'رقم التحويل':'Destination number'}: <bdi dir="ltr">{row.destinationNumber.slice(0,3)} **** {row.destinationNumber.slice(-4)}</bdi></p>}
 <ol className="space-y-2 border-t border-border pt-3 text-sm"><li>✓ {ar?'تم إرسال الطلب':'Request sent'}</li><li>{row.reviewedAt?'✓':'○'} {row.status==='rejected'?(ar?'تم الرفض':'Declined'):(ar?'موافقة الإدارة':'Admin approval')}{row.reviewedAt&&<span className="block text-xs text-muted-foreground">{formatTime(row.reviewedAt,ar)}</span>}</li>{row.status!=='rejected'&&<li>{completed?'✓':'○'} {row.resolution==='wallet'?(ar?'إضافة للمحفظة':'Wallet credit'):(ar?'التحويل':'Transfer')}{row.completedAt&&<span className="block text-xs text-muted-foreground">{formatTime(row.completedAt,ar)}</span>}</li>}</ol>
 {row.status==='rejected'&&row.rejectionReason&&<p className="rounded-lg bg-muted p-3 text-sm">{ar?'سبب الرفض: ':'Reason: '}{row.rejectionReason}</p>}
 {completed&&row.resolution==='external'&&(row.hasProof?<div className="grid grid-cols-2 gap-2"><a className="inline-flex items-center justify-center gap-2 rounded-lg border border-border p-2 text-sm font-semibold" href={proofUrl(row.participantId)} target="_blank" rel="noopener noreferrer"><FileImage className="h-4 w-4"/>{ar?'عرض الصورة':'View receipt'}</a><a className="rounded-lg border border-border p-2 text-center text-sm font-semibold" href={proofUrl(row.participantId,true)}>{ar?'تحميل الصورة':'Download receipt'}</a></div>:<p className="text-xs text-muted-foreground">{ar?'تم الاسترداد بدون صورة تحويل.':'Refund completed without a proof image.'}</p>)}
 </article>;
}
export function PlayerRefundRequests(){
 const {lang}=useI18n(),ar=lang==='ar',enabled=useCloudflareApplication();
 const [rows,setRows]=useState<RefundRequest[]>([]),[loading,setLoading]=useState(true),[error,setError]=useState(false);
 const load=async()=>{setError(false);try{setRows((await applicationRequest<List>(API+'refund-requests')).requests);}catch{setError(true);}finally{setLoading(false);}};
 useEffect(()=>{if(!enabled)return;void load();const refresh=()=>void load();window.addEventListener('playza-refund-changed',refresh);window.addEventListener('focus',refresh);return()=>{window.removeEventListener('playza-refund-changed',refresh);window.removeEventListener('focus',refresh);};},[enabled]);
 if(!enabled)return null;
 return <section className={sectionClass}><div className="flex items-center justify-between gap-2"><h2 className="font-bold">{ar?'طلبات الاسترداد':'Refund requests'}</h2><Button size="sm" variant="outline" onClick={()=>void load()}>{ar?'تحديث':'Refresh'}</Button></div>{loading?<p role="status" className="text-sm text-muted-foreground">{ar?'جارٍ التحميل…':'Loading…'}</p>:error?<p role="alert" className="text-sm text-error-ink">{ar?'تعذّر تحميل الطلبات.':'Could not load refund requests.'}</p>:!rows.length?<p className="text-sm text-muted-foreground">{ar?'لسه مفيش طلبات استرداد.':'No refund requests yet.'}</p>:rows.map(r=><RefundStatusCard key={r.participantId} row={r} ar={ar}/>)}</section>;
}

export function AdminRefundRequests(){
 const {lang}=useI18n(),ar=lang==='ar',s=(a:string,b:string)=>ar?a:b;
 const [rows,setRows]=useState<RefundRequest[]>([]),[filter,setFilter]=useState<State|'all'>('all'),[selected,setSelected]=useState<string|null>(null),[loading,setLoading]=useState(true),[error,setError]=useState(''),[busy,setBusy]=useState(false),[verified,setVerified]=useState(false),[originalRef,setOriginalRef]=useState(''),[transferRef,setTransferRef]=useState(''),[sent,setSent]=useState(false),[reason,setReason]=useState(''),[rejecting,setRejecting]=useState(false),[proof,setProof]=useState<File|null>(null);
 const row=rows.find(r=>r.participantId===selected)??null;
 const lock=useRef(false);
 const load=async()=>{setError('');try{const q=(await applicationRequest<List>(API+'admin-refund-requests')).requests;setRows(q);setSelected(prev=>prev&&q.some(x=>x.participantId===prev)?prev:q[0]?.participantId??null);}catch(e){setError(errorLabel(e,ar));}finally{setLoading(false);}};
 useEffect(()=>{void load();},[]);
 useEffect(()=>{setVerified(false);setOriginalRef(row?.verifiedPaymentReference??'');setTransferRef('');setSent(false);setReason('');setRejecting(false);setProof(null);},[row?.participantId,row?.status,row?.verifiedPaymentReference]);
 const act=async(action:'approve'|'reject'|'finish')=>{
  if(!row||lock.current)return;
  lock.current=true;setBusy(true);setError('');
  try{
   if(action==='finish'&&proof&&!row.proofUploaded){
    // Upload is optional, never transfers money. On an upload error retain
    // the approved claim; admin can retry or remove the file and finish.
    await applicationRequest(proofUrl(row.participantId),{method:'PUT',body:proof,headers:{'Content-Type':proof.type||'application/octet-stream'}});
   }
   await applicationRequest(API+'admin-refund-requests',post({participantId:row.participantId,action,...(action==='approve'?{confirmedPayment:verified,confirmedAmountPiastres:row.totalPiastres,...(row.method!=='wallet'?{originalPaymentReference:originalRef.trim()}:{})}:action==='reject'?{reason:reason.trim()}:{transferCompleted:sent,transferReference:transferRef.trim()})}));
   toast.success(s('تم حفظ العملية.','Saved.'));tellChanged();await load();
  }catch(e){const message=errorLabel(e,ar);await load();setError(message);}finally{lock.current=false;setBusy(false);}
 };
 const visible=rows.filter(r=>filter==='all'||r.status===filter);
 return <main className="mx-auto max-w-6xl space-y-5 pb-10" dir={ar?'rtl':'ltr'}>
 <div className="flex flex-wrap items-start justify-between gap-3"><div><Link href="/admin" className="text-sm font-semibold text-muted-foreground">{s('رجوع للإدارة','Back to admin')}</Link><h1 className="mt-2 text-2xl font-extrabold">{s('طلبات الاسترداد','Refund requests')}</h1><p className="mt-1 text-sm text-muted-foreground">{s('راجع الطلبات وتابع كل تحويل حتى اكتماله.','Review requests and track transfers to completion.')}</p></div><Button variant="outline" onClick={()=>void load()} disabled={busy}>{s('تحديث','Refresh')}</Button></div>
 <div className="grid grid-cols-3 gap-2">{(['pending','approved','completed'] as const).map(st=><button type="button" key={st} onClick={()=>setFilter(st)} className={'rounded-xl border bg-card p-3 text-start '+(filter===st?'border-primary ring-1 ring-primary':'border-border')}><strong className="block text-2xl">{rows.filter(r=>r.status===st).length}</strong><span className="text-xs text-muted-foreground">{statusText(st,ar)}</span></button>)}</div>
 <div className="flex flex-wrap gap-2">{(['all','pending','approved','completed','rejected'] as const).map(st=><Button type="button" variant={filter===st?'default':'outline'} key={st} size="sm" onClick={()=>setFilter(st)}>{st==='all'?s('كل الطلبات','All requests'):statusText(st,ar)}</Button>)}</div>
 {error&&<p role="alert" className="rounded-xl border border-negative-300 bg-card p-3 text-sm text-error-ink">{error}</p>}
 <div className="grid gap-4 lg:grid-cols-[1fr_1fr]"><section className={sectionClass}>{loading?<p role="status">{s('جارٍ التحميل…','Loading…')}</p>:!visible.length?<p className="text-sm text-muted-foreground">{s('مفيش طلبات بالحالة دي.','No requests with this status.')}</p>:visible.map(r=><button key={r.participantId} type="button" onClick={()=>setSelected(r.participantId)} className={'w-full space-y-2 rounded-xl border p-3 text-start '+(selected===r.participantId?'border-primary ring-1 ring-primary':'border-border')}><div className="flex flex-wrap items-center justify-between gap-2"><strong>{r.payerName}</strong><Status status={r.status} ar={ar}/></div><p className="text-sm">{r.title}</p><div className="flex flex-wrap justify-between gap-2 text-xs text-muted-foreground"><span>{methodText(r,ar)}</span>{r.totalPiastres!=null&&<strong>{formatMoney(r.totalPiastres,ar)}</strong>}</div></button>)}</section>
 {row&&<section className={sectionClass}><div className="flex flex-wrap justify-between gap-3"><h2 className="font-bold">{s('تفاصيل الطلب','Request details')}</h2><Status status={row.status} ar={ar}/></div><p className="text-xs text-muted-foreground break-all">{row.participantId}</p>
 <dl className="divide-y divide-border text-sm">{[[s('اللاعب','Player'),row.payerName],[s('الماتش','Match'),row.title],[s('المبلغ','Amount'),row.totalPiastres!=null?formatMoney(row.totalPiastres,ar):'—'],[s('طريقة الاسترداد','Refund method'),methodText(row,ar)],[s('رقم التحويل','Destination number'),row.destinationNumber??'—'],[s('وقت الطلب','Requested'),formatTime(row.requestedAt,ar)],[s('آخر موعد','Deadline'),row.cutoffAt?formatTime(row.cutoffAt,ar):'—']].map(([k,v])=><div key={k} className="flex items-center justify-between gap-3 py-2"><dt className="text-muted-foreground">{k}</dt><dd className="font-semibold text-end" dir="auto">{v}</dd></div>)}</dl>
 {row.legacy?<div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">{s('طلب قديم بدون اختيار طريقة الاسترداد. لازم تحدد مع اللاعب، أو تراجع الطلب من أدوات الإدارة القديمة في المحفظة.','Legacy request without an explicit destination. Confirm with the player or review using legacy wallet admin tools.')} <Link className="underline" href="/dashboard/wallet">{s('المحفظة','Wallet')}</Link></div>:row.status==='pending'?<div className="space-y-3">
 {row.blocker&&<p className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">{errorLabel({code:row.blocker},ar)}</p>}
 {!rejecting?<><p className="text-xs text-muted-foreground">{s('راجع مبلغ الدفع والمرجع الأصلي قبل الموافقة. مفيش تحويل تلقائي لأي مبلغ.','Verify the original paid amount and reference. No money is sent automatically.')}</p>
 {row.method!=='wallet'&&<label className="block text-sm font-semibold">{s('مرجع الدفع الأصلي المتحقق منه','Verified original payment reference')}<input className={inputClass} dir="ltr" maxLength={200} value={originalRef} disabled={!!row.verifiedPaymentReference} onChange={e=>setOriginalRef(e.target.value)}/></label>}
 <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={verified} onChange={e=>setVerified(e.target.checked)}/>{s('راجعت الدفع الفعلي والمبلغ','Verified actual payment and amount')}</label>
 <div className="flex flex-wrap gap-2"><Button disabled={busy||!!row.blocker||!verified||row.totalPiastres==null||row.method!=='wallet'&&!originalRef.trim()} onClick={()=>void act('approve')}>{s('موافقة على الطلب','Approve request')}</Button><Button variant="outline" onClick={()=>setRejecting(true)} disabled={busy}>{s('رفض','Reject')}</Button></div></>:<><label className="block text-sm font-semibold">{s('سبب الرفض (سيظهر للاعب)','Reason (shown to player)')}<textarea className={inputClass} value={reason} maxLength={500} onChange={e=>setReason(e.target.value)}/></label><div className="flex gap-2"><Button disabled={busy||!reason.trim()} onClick={()=>void act('reject')}>{s('تأكيد الرفض','Confirm rejection')}</Button><Button variant="outline" onClick={()=>setRejecting(false)} disabled={busy}>{s('رجوع','Back')}</Button></div></>}</div>:row.status==='approved'?row.ownedByMe?<div className="space-y-3"><p className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm font-semibold text-amber-900">{s('تم إلغاء الحجز وحجز عملية الاسترداد لحسابك. راجع سجل التحويل قبل إرسال المبلغ، ولو اتحوّل قبل كده ما تبعتوش تاني.','The booking was released and the refund reserved to you. Check transaction history; never send it twice.')}</p><label className="block text-sm font-semibold">{s('مرجع التحويل الفعلي','Actual outgoing transfer reference')}<input className={inputClass} dir="ltr" value={transferRef} maxLength={200} onChange={e=>setTransferRef(e.target.value)}/></label><label className="block text-sm font-semibold">{s('صورة التحويل (اختياري)','Proof image (optional)')}{row.proofUploaded?<a href={proofUrl(row.participantId)} target="_blank" rel="noopener noreferrer" className="block underline">{s('عرض الصورة المرفقة','View attached image')}</a>:<input type="file" accept="image/png,image/jpeg,image/webp" className="block w-full text-sm" onChange={e=>setProof(e.target.files?.[0]??null)}/>}</label>{proof&&<Button variant="outline" size="sm" disabled={busy} onClick={()=>setProof(null)}>{s('متابعة من غير الصورة','Continue without image')}</Button>}<label className="flex gap-2 text-sm"><input type="checkbox" checked={sent} onChange={e=>setSent(e.target.checked)}/>{s('تأكدت إن التحويل اتنفذ بالفعل','I confirm that the transfer has already been sent')}</label><Button className="w-full" disabled={busy||!sent||!transferRef.trim()} onClick={()=>void act('finish')}>{s('تأكيد إتمام التحويل','Record completed transfer')}</Button></div>:<p className="rounded-lg border border-amber-300 p-3 text-sm">{s('التحويل محجوز لأدمن آخر. لا تحول أي مبلغ.','Reserved to another administrator. Do not send money.')}</p>:<RefundStatusCard row={row} ar={ar}/>}
 </section>}</div></main>;
}
