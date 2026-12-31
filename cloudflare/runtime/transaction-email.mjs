import {nativeEmailReady,nativeRecipientAllowed,reserveNativeEmailAttempt,deliverNativeEmail} from './native-email.mjs';
const escape=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const email=v=>typeof v==='string'&&/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(v)&&v.length<=254;
export function transactionEmail(event,member){
 const name=String(member.name??'Playza member').slice(0,120),welcome=event.kind==='welcome',wallet=event.kind==='wallet';
 const amount=Number(event.amount_piastres)/100,item=String(event.item??'').slice(0,150),method=String(event.method??'').slice(0,30);
 const subject=welcome?'Welcome to Playza | أهلاً بيك في بلايزا':wallet?'Playza wallet booking confirmed | تم الحجز من المحفظة':'Playza payment confirmed | تم تأكيد الدفع';
 const summary=welcome?'Your Playza account is ready.':wallet?'Your booking used your existing wallet balance. No new external payment was collected.':'Your payment has been verified.';
 const ar=welcome?'أهلاً بيك في بلايزا. حسابك جاهز.':wallet?'تم تأكيد الحجز باستخدام رصيد محفظتك الحالي من غير دفع خارجي جديد.':'تم تأكيد دفعتك.';
 const detail=welcome?'':`<table role="presentation" style="width:100%;border-collapse:collapse"><tr><td style="padding:12px;color:#56677e">Item</td><td style="text-align:right;padding:12px">${escape(item)}</td></tr><tr><td style="padding:12px;color:#56677e">Amount</td><td style="text-align:right;padding:12px;font-weight:700">EGP ${amount.toFixed(2)}</td></tr><tr><td style="padding:12px;color:#56677e">Method</td><td style="text-align:right;padding:12px">${escape(method)}</td></tr></table>`;
 return {subject,text:`Hi ${name},\n${summary}\n${welcome?'':item+' · EGP '+amount.toFixed(2)+' · '+method+'\n'}${ar}\nhttps://playza.life`,html:`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="background:#f2f5f8;margin:0;color:#101b2d;font:16px Arial,sans-serif"><table role="presentation" style="width:100%" cellpadding="16"><tr><td align="center"><table role="presentation" style="max-width:540px;width:100%;border-radius:18px;overflow:hidden;background:white"><tr><td style="background:#101b2d;color:white;padding:28px;font-size:28px;font-weight:900;letter-spacing:1px">PLAYZA</td></tr><tr><td style="padding:32px"><h2 style="margin:0 0 14px">Hi ${escape(name)}</h2><p style="line-height:1.5">${summary}</p>${detail}<p dir="rtl" style="text-align:right;line-height:1.5">${ar}</p><a href="https://playza.life" style="display:inline-block;background:#152e54;color:white;padding:14px 22px;border-radius:8px;text-decoration:none">Open Playza</a></td></tr><tr><td style="background:#f8fafb;color:#56677e;padding:20px">Playza · Transactional message</td></tr></table></td></tr></table></body></html>`};
}
export async function dispatchTransactionEmails(db,env,now=Date.now(),fetcher=fetch){
 const native=env.PLAYZA_EMAIL_PROVIDER==='cloudflare';
 const sender=env.PLAYZA_TRANSACTION_FROM_EMAIL??env.EMAIL_FROM,key=env.RESEND_API_KEY,activation=Date.parse(env.PLAYZA_EMAIL_ENABLED_AT??'');
 if(env.PLAYZA_TRANSACTION_EMAIL_ENABLED!=='true'||!Number.isFinite(activation)||activation>now||(native?!nativeEmailReady(env):(!key||!sender||!/^(?:Playza\s*<)?[a-z0-9._%+-]+@(?:[a-z0-9-]+\.)*playza\.life>?$/i.test(sender)||sender.includes('<')!==sender.endsWith('>'))))return {disabled:true,sent:0};
 const ts=new Date(now).toISOString(),since=new Date(Math.max(activation,now-23*3600000)).toISOString();
 await db.prepare("UPDATE playza_native_email_events SET status='expired',completed_at=? WHERE status IN('pending','retry') AND julianday(created_at)<julianday(?)").bind(ts,since).run();
 const {results}=await db.prepare("SELECT * FROM playza_native_email_events WHERE status IN('pending','retry') AND julianday(created_at)>=julianday(?) AND julianday(created_at)<=julianday(?) AND (attempted_at IS NULL OR julianday(attempted_at)<julianday(?) ) ORDER BY created_at LIMIT 20").bind(since,ts,new Date(now-60000).toISOString()).all();let sent=0,skipped=0,failed=0;
 for(const event of results){
  const member=await db.prepare("SELECT p.name,p.email FROM profiles p JOIN _playza_auth_users u ON u.id=p.id WHERE p.id=? AND p.email IS NOT NULL AND lower(p.email)=lower(json_extract(u.record_json,'$.email')) AND json_extract(u.record_json,'$.email_confirmed_at') IS NOT NULL AND json_extract(u.record_json,'$.deleted_at') IS NULL AND coalesce(json_extract(u.record_json,'$.is_anonymous'),0)=0 AND (json_extract(u.record_json,'$.banned_until') IS NULL OR julianday(json_extract(u.record_json,'$.banned_until'))<=julianday('now'))").bind(event.recipient_id).first();
  if(!member||!email(member.email)||!['welcome','receipt','wallet'].includes(event.kind)||event.kind!=='welcome'&&(!Number.isSafeInteger(event.amount_piastres)||event.amount_piastres<=0)){await db.prepare("UPDATE playza_native_email_events SET status='skipped',completed_at=? WHERE id=? AND status IN('pending','retry')").bind(ts,event.id).run();skipped++;continue;}
  const claim=await db.prepare("UPDATE playza_native_email_events SET status='sending',attempted_at=? WHERE id=? AND status IN('pending','retry') RETURNING id").bind(ts,event.id).first();if(!claim)continue;
  let state='retry';
  if(native){
   if(!nativeRecipientAllowed(env,member.email))state='skipped';
   else if(!await reserveNativeEmailAttempt(db,'event:'+event.id+':'+ts,now))state='retry';
   else state=await deliverNativeEmail(env,member.email,transactionEmail(event,member));
  }else try{const r=await fetcher('https://api.resend.com/emails',{method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),headers:{authorization:'Bearer '+key,'content-type':'application/json','idempotency-key':'playza-native/'+event.id},body:JSON.stringify({from:sender,to:member.email,...transactionEmail(event,member)})});state=r.ok?'sent':r.status===429||r.status>=500?'retry':'failed';}catch{}
  await db.prepare("UPDATE playza_native_email_events SET status=?,completed_at=? WHERE id=? AND status='sending' AND attempted_at=?").bind(state,state==='retry'?null:ts,event.id,ts).run();if(state==='sent')sent++;else failed++;
 }
 // Sending rows left by an interrupted Worker get one retry using the same
 // provider idempotency key, strictly inside the provider's 24h window.
 if(native)await db.prepare("UPDATE playza_native_email_events SET status='uncertain',completed_at=? WHERE status='sending' AND julianday(attempted_at)<julianday(?)").bind(ts,new Date(now-5*60000).toISOString()).run();
 else await db.prepare("UPDATE playza_native_email_events SET status='retry' WHERE status='sending' AND julianday(created_at)>=julianday(?) AND julianday(attempted_at)<julianday(?)").bind(since,new Date(now-5*60000).toISOString()).run();
 return {sent,skipped,failed};
}
