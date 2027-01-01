"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { applicationRequest } from "@/lib/cloudflare/application-client";
import { useI18n } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { QueryState } from "@/components/shared/query-state";
import { toast } from "sonner";
type Registration={academy_id:string;name:string;country:string;governorate:string;area:string;founder_name:string;founder_email:string;founder_phone:string;pool_claims:number;requested_courts:{id:string;name:string;address:string|null;area:string|null;governorate:string|null}[]};
const request=<T,>(body:unknown)=>applicationRequest<T>('/api/cloudflare/account/admin-management',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});

export function AcademyRegistrationReviews(){
 const {lang}=useI18n(),ar=lang==='ar';const qc=useQueryClient();
 const query=useQuery({queryKey:['academy-registration-reviews'],queryFn:()=>request<{rows:Registration[]}>({action:'academy-registrations'})});
 const [notes,setNotes]=useState<Record<string,string>>({}),[busy,setBusy]=useState<string|null>(null);
 async function review(row:Registration,approve:boolean){
  if(busy)return;
  const note=notes[row.academy_id]?.trim()||null;
  if(!approve&&!note){toast.error(ar?'اكتب سبب الرفض':'Enter a rejection reason');return;}
  if(approve&&!confirm(ar?'اعتماد نشر الأكاديمية وربط الملاعب المشتركة المطلوبة بدون نقل ملكيتها؟':'Approve the public academy listing and link requested shared courts without transferring ownership?'))return;
  setBusy(row.academy_id);
  try{await request({action:'review-academy-registration',academyId:row.academy_id,approve,note});await Promise.all([query.refetch(),qc.invalidateQueries({queryKey:['all-academies']}),qc.invalidateQueries({queryKey:['platform-records']})]);toast.success(ar?'تم حفظ القرار':'Review saved');}
  catch(e){toast.error(e instanceof Error?e.message:ar?'تعذر حفظ القرار':'Could not save review');}
  finally{setBusy(null);}
 }
 return <section className="space-y-3 rounded-xl border p-4"><h3 className="text-lg font-bold">{ar?'طلبات تسجيل الأكاديميات':'Academy registration requests'}</h3><QueryState queries={[query]}>
 {query.data?.rows.length===0&&<p className="text-sm text-muted-foreground">{ar?'لا توجد طلبات بانتظار الاعتماد.':'No applications awaiting review.'}</p>}
 {query.data?.rows.map(row=><article key={row.academy_id} className="space-y-2 rounded-lg border p-3"><h4 className="font-semibold">{row.name}</h4><p className="text-sm">{row.country} · {row.governorate} · {row.area}</p><p className="text-sm">{row.founder_name} · {row.founder_email} · {row.founder_phone}</p><p className="text-sm">{ar?'الملاعب المشتركة المطلوبة':'Requested shared courts'}: {row.pool_claims}</p>{row.requested_courts.map(c=><p key={c.id} className="text-sm">• {c.name} · {[c.address,c.area,c.governorate].filter(Boolean).join(" · ")}</p>)}<label className="block text-sm">{ar?'ملاحظات المراجعة / سبب الرفض':'Review note / rejection reason'}<Input value={notes[row.academy_id]??''} maxLength={1000} onChange={e=>setNotes({...notes,[row.academy_id]:e.target.value})}/></label><div className="flex flex-wrap gap-2"><Button disabled={!!busy} onClick={()=>void review(row,true)}>{ar?'اعتماد ونشر':'Approve and publish'}</Button><Button variant="outline" disabled={!!busy} onClick={()=>void review(row,false)}>{ar?'رفض النشر':'Reject publication'}</Button></div></article>)}
 </QueryState></section>;
}
