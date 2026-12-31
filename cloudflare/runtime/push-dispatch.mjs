import {sha256,ApiError,uuid,isPlatformAdmin} from './security.mjs';
import {configuredPushKinds,pushProvider,payloadFor} from './push-providers.mjs';
const rows=async(db,sql,...args)=>(await db.prepare(sql).bind(...args).all()).results;
const live="s.revoked_at IS NULL AND u.id=s.user_id AND json_extract(u.record_json,'$.deleted_at') IS NULL AND (json_extract(u.record_json,'$.banned_until') IS NULL OR julianday(json_extract(u.record_json,'$.banned_until'))<=julianday('now')) AND coalesce(json_extract(u.record_json,'$.is_anonymous'),0)=0";
const activeFrom="FROM playza_native_push_sessions p JOIN playza_runtime_sessions s ON s.user_id=p.user_id AND s.token_hash=p.session_hash JOIN _playza_auth_users u ON u.id=p.user_id JOIN profiles q ON q.id=p.user_id AND q.is_active=1 WHERE "+live;
export function pushAllowed(p,kind,now){
 if(!p)return true;
 if(p.push_enabled===0||kind.startsWith('game_')&&p.games===0||['payment','renewal','training_payment'].includes(kind)&&p.payments===0||['attendance','evaluation','training_reminder'].includes(kind)&&p.training===0)return false;
 const a=p.quiet_start,b=p.quiet_end;if(a==null&&b==null||a===b)return true;if(!Number.isInteger(a)||!Number.isInteger(b)||a<0||a>23||b<0||b>23)return false;
 let h;try{h=Number(new Intl.DateTimeFormat('en-GB',{timeZone:p.timezone??'Africa/Cairo',hour:'2-digit',hourCycle:'h23'}).format(new Date(now)))}catch{return false}
 return !(a<b?h>=a&&h<b:h>=a||h<b);
}
const enabled=(env,now)=>env.PLAYZA_PUSH_DISPATCH_ENABLED==='true'&&typeof env.PLAYZA_PUSH_ENABLED_AT==='string'&&Number.isFinite(Date.parse(env.PLAYZA_PUSH_ENABLED_AT))&&Date.parse(env.PLAYZA_PUSH_ENABLED_AT)<=now&&configuredPushKinds(env).length>0;
export async function dispatchPush(db,env,now=Date.now(),sender=null){
 if(!enabled(env,now))return {disabled:true,sent:0,failed:0};
 const since=new Date(Math.max(Date.parse(env.PLAYZA_PUSH_ENABLED_AT),now-15*60000)).toISOString(),ts=new Date(now).toISOString(),kinds=configuredPushKinds(env);
 await db.prepare("UPDATE playza_native_push_events SET status='expired',completed_at=? WHERE status='pending' AND julianday(created_at)<julianday(?)").bind(ts,since).run();
 const events=await rows(db,"SELECT * FROM playza_native_push_events WHERE status='pending' AND julianday(created_at)>=julianday(?) AND julianday(created_at)<=julianday(?) ORDER BY created_at,id LIMIT 20",since,ts);
 const send=sender??pushProvider(env);let sent=0,failed=0,skipped=0;
 for(const event of events){
  const prefs=await db.prepare('SELECT * FROM notification_preferences WHERE user_id=?').bind(event.recipient_id).first();
  if(!pushAllowed(prefs,event.kind,now)){await db.prepare("UPDATE playza_native_push_events SET status='skipped',completed_at=? WHERE id=? AND status='pending'").bind(ts,event.id).run();skipped++;continue;}
  const bindings=await rows(db,"SELECT p.kind,p.device_key,p.user_id,p.session_hash,p.updated_at "+activeFrom+" AND p.user_id=? AND julianday(p.updated_at)<=julianday(?) ORDER BY p.updated_at DESC LIMIT 20",event.recipient_id,event.created_at);
  for(const k of kinds){
   const table=k==='web'?'push_subscriptions':'mobile_push_tokens',column=k==='web'?'endpoint':'token';
   const devices=await rows(db,`SELECT * FROM ${table} WHERE user_id=? LIMIT 20`,event.recipient_id);
   for(const device of devices){
    const hash=await sha256(device[column]),binding=bindings.find(b=>b.kind===k&&b.device_key===hash);if(!binding)continue;
    // Claim only while the exact device/session mapping is live. Claims are
    // intentionally never retried after a potentially successful send.
    const claim=await db.prepare("INSERT OR IGNORE INTO playza_native_push_deliveries(event_id,kind,device_key,user_id,session_hash,state,claimed_at) SELECT ?,p.kind,p.device_key,p.user_id,p.session_hash,'sending',? "+activeFrom+" AND p.kind=? AND p.device_key=? AND p.user_id=? AND p.session_hash=? AND julianday(p.updated_at)<=julianday(?) AND EXISTS(SELECT 1 FROM playza_native_push_events e WHERE e.id=? AND e.status='pending') RETURNING event_id").bind(event.id,ts,k,hash,event.recipient_id,binding.session_hash,event.created_at,event.id).first();
    if(!claim)continue;
    // Recheck after claim in case logout, account switch or quiet hours changed.
    const still=await db.prepare("SELECT 1 ok "+activeFrom+" AND p.kind=? AND p.device_key=? AND p.user_id=? AND p.session_hash=?").bind(k,hash,event.recipient_id,binding.session_hash).first();
    const current=await db.prepare('SELECT * FROM notification_preferences WHERE user_id=?').bind(event.recipient_id).first();
    const exact=await db.prepare(`SELECT * FROM ${table} WHERE ${column}=? AND user_id=?`).bind(device[column],event.recipient_id).first();
    let result='skipped';
    if(still&&exact&&pushAllowed(current,event.kind,sender?now:Date.now())){try{result=await send(k,exact,event);if(!['sent','invalid','failed'].includes(result))result='uncertain';}catch{result='uncertain'}}
    if(result==='invalid'){
     await db.batch([db.prepare(`DELETE FROM ${table} WHERE ${column}=? AND user_id=? AND EXISTS(SELECT 1 FROM playza_native_push_sessions p WHERE p.kind=? AND p.device_key=? AND p.user_id=? AND p.session_hash=?)`).bind(device[column],event.recipient_id,k,hash,event.recipient_id,binding.session_hash),db.prepare('DELETE FROM playza_native_push_sessions WHERE kind=? AND device_key=? AND user_id=? AND session_hash=?').bind(k,hash,event.recipient_id,binding.session_hash)]);
    }
    await db.prepare("UPDATE playza_native_push_deliveries SET state=?,completed_at=? WHERE event_id=? AND kind=? AND device_key=? AND state='sending'").bind(result,new Date().toISOString(),event.id,k,hash).run();
    if(result==='sent')sent++;else if(result==='skipped')skipped++;else failed++;
   }
  }
  await db.prepare("UPDATE playza_native_push_events SET status='completed',completed_at=? WHERE id=? AND status='pending'").bind(ts,event.id).run();
 }
 return {sent,failed,skipped,events:events.length};
}
export async function queueBroadcast(db,session,input,env,now=Date.now()){
 if(!isPlatformAdmin(session.account)||!session.account.email_confirmed_at)throw new ApiError(403,'ADMIN_REQUIRED');
 if(!enabled(env,now))throw new ApiError(503,'PUSH_DELIVERY_NOT_CONFIGURED');
 const id=input.requestId,title=typeof input.title==='string'?input.title.trim():'',body=typeof input.body==='string'?input.body.trim():'',link=input.link??'/community';
 if(!uuid(id)||!title||title.length>150||body.length>500||typeof link!=='string'||payloadFor({title,body,link,kind:'broadcast',id}).data.url!==link)throw new ApiError(400,'INVALID_BROADCAST');
 const hash=await sha256(JSON.stringify({title,body,link})),actor=session.account.id,ts=new Date(now).toISOString();
 const replay=async()=>{const p=await db.prepare('SELECT * FROM playza_native_push_broadcasts WHERE id=?').bind(id).first();if(!p)return null;if(p.actor_id!==actor||p.input_hash!==hash)throw new ApiError(409,'REQUEST_ID_REUSED');return {queued:p.queued,replayed:true}};
 const old=await replay();if(old)return old;
 const kinds=configuredPushKinds(env),params=kinds.map(()=>'?').join(',');
 try{await db.batch([
  db.prepare("INSERT OR REPLACE INTO playza_runtime_assert(id,ok) SELECT 1,count(*) FROM playza_runtime_sessions s JOIN _playza_auth_users u ON u.id=s.user_id WHERE s.token_hash=? AND s.user_id=? AND "+live+" AND lower(json_extract(u.record_json,'$.email'))=? AND json_extract(u.record_json,'$.email_confirmed_at') IS NOT NULL").bind(session.hash,actor,session.account.email.toLowerCase()),
  db.prepare("INSERT INTO playza_native_push_broadcasts(id,actor_id,input_hash,queued,created_at) SELECT ?,?,?,count(DISTINCT p.user_id),? "+activeFrom+" AND p.kind IN("+params+") AND NOT EXISTS(SELECT 1 FROM notification_preferences n WHERE n.user_id=p.user_id AND n.push_enabled=0)").bind(id,actor,hash,ts,...kinds),
  db.prepare("INSERT INTO playza_native_push_events(id,recipient_id,kind,title,body,link,created_at) SELECT ?||':'||p.user_id,p.user_id,'broadcast',?,?,?,? "+activeFrom+" AND p.kind IN("+params+") AND NOT EXISTS(SELECT 1 FROM notification_preferences n WHERE n.user_id=p.user_id AND n.push_enabled=0) GROUP BY p.user_id").bind(id,title,body,link,ts,...kinds)
 ]);}catch{const p=await replay();if(p)return p;throw new ApiError(409,'BROADCAST_CONFLICT')}
 return await replay();
}
