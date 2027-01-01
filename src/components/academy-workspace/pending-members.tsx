"use client";
import { useState } from 'react';
import { useQuery,useQueryClient } from '@tanstack/react-query';
import { useI18n } from '@/lib/i18n';
import { useCloudflareApplication,applicationRequest } from '@/lib/cloudflare/application-client';
import { QueryState } from '@/components/shared/query-state';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';
type Member={member_id:string;name:string;email:string;phone:string;created_at:string};
export function PendingAcademyMembers({academyId}:{academyId:string}){
 const native=useCloudflareApplication(),{lang}=useI18n(),ar=lang==='ar',qc=useQueryClient(),[busy,setBusy]=useState<string|null>(null);
 const call=<T,>(body:unknown)=>applicationRequest<T>('/api/cloudflare/account/academy-member',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
 const query=useQuery({queryKey:['academy-pending-members',academyId],enabled:native,queryFn:()=>call<{rows:Member[]}>({action:'pending-academy-members',academyId})});
 if(!native)return null;
 return <section className="space-y-3 rounded-lg border p-3"><h3 className="font-semibold">{ar?'طلبات العضوية الجديدة':'New membership requests'}</h3><p className="text-sm text-muted-foreground">{ar?'الاعتماد يفعّل عضوية اللاعب فقط، بدون إضافة حصص مدفوعة أو تسجيل تحصيل.':'Approval activates membership only, without adding paid sessions or recording payment.'}</p><QueryState queries={[query]}>{query.data?.rows.length===0&&<p>{ar?'لا توجد طلبات جديدة.':'No pending requests.'}</p>}{query.data?.rows.map(m=><article key={m.member_id} className="space-y-2 rounded border p-3"><strong>{m.name}</strong><p className="text-sm">{m.email} · {m.phone}</p><Button disabled={!!busy} onClick={async()=>{if(!confirm(ar?'تأكيد اعتماد العضو بدون تسجيل أي مدفوعات؟':'Approve membership without recording payment?'))return;setBusy(m.member_id);try{await call({action:'approve-academy-member',academyId,memberId:m.member_id});await query.refetch();await qc.invalidateQueries({queryKey:['academy-workspace']});toast.success(ar?'تم اعتماد العضو':'Member approved');}catch(e){toast.error(e instanceof Error?e.message:ar?'تعذر الاعتماد':'Could not approve');}finally{setBusy(null);}}}>{ar?'اعتماد العضو':'Approve member'}</Button></article>)}</QueryState></section>;
}
