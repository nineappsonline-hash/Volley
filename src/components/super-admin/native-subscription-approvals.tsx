"use client";
import {useEffect,useState} from 'react';
import {useI18n} from '@/lib/i18n';
import {applicationRequest} from '@/lib/cloudflare/application-client';
import {Button} from '@/components/ui/button';
import {toast} from 'sonner';
import type {PlanSubscription} from '@/lib/types';
type Row=PlanSubscription&{buyer_name:string|null;academy_name:string|null;hasReceipt:boolean;historical:boolean;reviewable:boolean;payment_reference:string|null;review_reason:string|null};
const call=<T,>(body:unknown)=>applicationRequest<T>('/api/cloudflare/subscriptions',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
export function NativeSubscriptionApprovals(){
 const {lang}=useI18n(),ar=lang==='ar',s=(a:string,e:string)=>ar?a:e;
 const [rows,setRows]=useState<Row[]>([]),[loading,setLoading]=useState(true),[error,setError]=useState(false),[busy,setBusy]=useState(false),[offset,setOffset]=useState(0),[hasMore,setHasMore]=useState(false);
 const [selected,setSelected]=useState<Row|null>(null),[decision,setDecision]=useState<'approved'|'rejected'>('approved'),[reference,setReference]=useState(''),[amount,setAmount]=useState(''),[reason,setReason]=useState(''),[confirmed,setConfirmed]=useState(false);
 const load=async(page=offset)=>{setLoading(true);try{const r=await call<{rows:Row[];hasMore:boolean}>({action:'admin-list',offset:page});setRows(r.rows);setHasMore(r.hasMore);setOffset(page);setError(false);}catch{setError(true);}finally{setLoading(false);}};
 useEffect(()=>{void load(0)},[]);
 const choose=(r:Row,d:'approved'|'rejected')=>{setSelected(r);setDecision(d);setReference('');setAmount('');setReason('');setConfirmed(false)};
 const canSubmit=selected&&confirmed&&(decision==='approved'?reference.trim()&&amount.trim()&&Math.round(Number(amount)*100)===Math.round(selected.amount*100):reason.trim());
 const review=async()=>{if(!selected||!canSubmit||busy)return;setBusy(true);try{
  await call({action:'review',subscriptionId:selected.id,decision,confirmedPayment:decision==='approved',confirmedAmountPiastres:decision==='approved'?Math.round(Number(amount)*100):undefined,paymentReference:decision==='approved'?reference:undefined,confirmedNoPayment:decision==='rejected',reason:decision==='rejected'?reason:undefined});
  toast.success(s('تم تسجيل المراجعة.','Review saved.'));setSelected(null);await load();
 }catch(e){toast.error(s('لم يتم حفظ المراجعة؛ لا تغير الاشتراك. تحقق من المبلغ والمرجع.','Review not saved; entitlement unchanged. Verify the amount and reference.')+' '+(e as Error).message);}finally{setBusy(false)}};
 const money=(n:number)=>new Intl.NumberFormat(ar?'ar-EG':'en-EG',{style:'currency',currency:'EGP'}).format(n);
 const field='w-full rounded-lg border border-border bg-background px-3 py-2 text-sm';
 return <section className="space-y-4 rounded-2xl border bg-card p-4 sm:p-5">
  <div className="flex items-start justify-between gap-3"><div><h2 className="text-lg font-bold">{s('اشتراكات Playza','Playza platform subscriptions')}</h2><p className="text-sm text-muted-foreground">{s('راجع إيصال التحويل والمبلغ الفعلي قبل التفعيل. الاشتراكات التاريخية محتفظ بيها زي ما هي.','Verify the actual received payment before activation. Historical subscriptions are preserved unchanged.')}</p></div><Button variant="outline" size="sm" disabled={loading||busy} onClick={()=>void load()}>{s('تحديث','Refresh')}</Button></div>
  {loading&&<p>{s('جاري التحميل...','Loading…')}</p>}{error&&<p role="alert">{s('تعذر تحميل الاشتراكات.','Subscription list unavailable.')}</p>}
  {!loading&&!error&&!rows.length&&<p className="text-sm text-muted-foreground">{s('مفيش اشتراكات مسجلة.','No subscription records.')}</p>}
  {rows.map(r=><article key={r.id} className="space-y-2 rounded-xl border p-3">
   <div className="flex flex-wrap items-center justify-between gap-2"><strong>{r.kind==='academy'?r.academy_name??s('أكاديمية','Academy'):r.buyer_name??s('عضو','Member')} · {r.plan.toUpperCase()}</strong><span className="rounded-full border px-2 py-1 text-xs">{r.receipt_status==='pending'?s('قيد المراجعة','Pending'):r.receipt_status==='verified'?s('تم الاعتماد','Verified'):s('مرفوض','Rejected')}</span></div>
   <p className="text-sm">{money(r.amount)} · {r.billing_cycle} · {r.method}</p><p className="text-xs text-muted-foreground">{r.buyer_name??r.user_id} · {r.created_at?.slice(0,10)}</p>
   {r.payment_reference&&<p className="text-xs">{s('مرجع التحويل','Transfer reference')}: {r.payment_reference}</p>}
   {r.review_reason&&<p className="text-xs">{s('سبب الرفض','Reason')}: {r.review_reason}</p>}
   <div className="flex flex-wrap gap-2">{r.hasReceipt&&<Button asChild variant="outline" size="sm"><a href={'/api/cloudflare/subscriptions?receipt='+encodeURIComponent(r.id)} target="_blank" rel="noreferrer">{s('عرض الإيصال الخاص','View private receipt')}</a></Button>}
   {r.reviewable&&<><Button size="sm" disabled={busy} onClick={()=>choose(r,'approved')}>{s('تأكيد الدفع','Approve verified payment')}</Button><Button variant="outline" size="sm" disabled={busy} onClick={()=>choose(r,'rejected')}>{s('رفض','Reject')}</Button></>}</div>
   {r.historical&&r.receipt_status==='pending'&&<p className="text-xs text-warning-ink">{s('سجل تاريخي قيد المراجعة والمطابقة. لا يتم تفعيله أو إلغاؤه تلقائيًا.','Historical record requires reconciliation; no automatic activation or cancellation.')}</p>}
  </article>)}
  {selected&&<form className="space-y-3 rounded-xl border border-primary p-4" onSubmit={e=>{e.preventDefault();void review()}}>
   <h3 className="font-bold">{selected.buyer_name??selected.user_id} · {money(selected.amount)}</h3>
   {decision==='approved'?<><label className="block text-sm">{s('المبلغ الفعلي المستلم بالجنيه','Actual amount received in EGP')}<input type="number" min="0" step="0.01" className={field} required value={amount} onChange={e=>setAmount(e.target.value)}/></label><label className="block text-sm">{s('رقم مرجع التحويل الفعلي','Actual transfer reference')}<input required maxLength={200} className={field} value={reference} onChange={e=>setReference(e.target.value)}/></label></>:<label className="block text-sm">{s('سبب الرفض','Rejection reason')}<textarea required maxLength={500} className={field} value={reason} onChange={e=>setReason(e.target.value)}/></label>}
   <label className="flex gap-2 text-sm"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>{decision==='approved'?s('تأكدت من استلام المبلغ كاملًا ومطابقته بالتحويل.','I verified the full payment against the incoming transaction.'):s('تأكدت إن مفيش مبلغ وصل؛ مفيش استرداد مطلوب.','I verified no funds were received; no refund is due.')}</label>
   <div className="flex gap-2"><Button type="submit" disabled={busy||!canSubmit}>{s('تأكيد','Confirm')}</Button><Button type="button" variant="outline" disabled={busy} onClick={()=>setSelected(null)}>{s('رجوع','Back')}</Button></div>
  </form>}
  {(offset>0||hasMore)&&<div className="flex justify-between"><Button variant="outline" disabled={loading||offset===0} onClick={()=>void load(Math.max(0,offset-100))}>{s('السابق','Previous')}</Button><Button variant="outline" disabled={loading||!hasMore} onClick={()=>void load(offset+100)}>{s('التالي','Next')}</Button></div>}
 </section>
}
