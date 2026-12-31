import {ApiError,sha256} from './security.mjs';
import {requestPasswordReset} from './password-recovery.mjs';
import {resetEmailMessage} from './password-reset-template.mjs';

const FROM='no-reply@notify.playza.life', LIVE='https://playza.life', QA='https://playza-native-qa-web.zaitandfilter.workers.dev';
const validAddress=v=>typeof v==='string'&&v.length<=254&&/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(v);
export function nativeEmailReady(env){
 if(env.PLAYZA_EMAIL_PROVIDER!=='cloudflare'||typeof env.PLAYZA_EMAIL?.send!=='function'||env.PLAYZA_EMAIL_ORIGIN!==LIVE&&env.PLAYZA_EMAIL_ORIGIN!==QA)return false;
 if(env.PLAYZA_EMAIL_ORIGIN===QA&&!validAddress(env.PLAYZA_EMAIL_QA_RECIPIENT))return false;
 if(env.PLAYZA_EMAIL_ORIGIN===LIVE&&env.PLAYZA_EMAIL_QA_RECIPIENT)return false;
 return true;
}
export function nativeRecipientAllowed(env,recipient){
 return nativeEmailReady(env)&&validAddress(recipient)&&(!env.PLAYZA_EMAIL_QA_RECIPIENT||recipient.toLowerCase()===env.PLAYZA_EMAIL_QA_RECIPIENT.toLowerCase());
}
export async function reserveNativeEmailAttempt(db,id,now=Date.now()){
 const cutoff=new Date(now-30*86400000).toISOString(),daily=new Date(now-86400000).toISOString(),ts=new Date(now).toISOString();
 // D1 executes this single INSERT atomically; rejected/uncertain sends still
 // consume budget. Rolling limits are intentionally below the included allowance.
 await db.prepare('DELETE FROM playza_native_email_attempts WHERE created_at<?').bind(cutoff).run();
 const r=await db.prepare(`INSERT OR IGNORE INTO playza_native_email_attempts(id,created_at)
 SELECT ?,? WHERE (SELECT count(*) FROM playza_native_email_attempts WHERE created_at>=?)<2000
 AND (SELECT count(*) FROM playza_native_email_attempts WHERE created_at>=?)<100 RETURNING id`).bind(id,ts,cutoff,daily).first();
 return Boolean(r);
}
export async function deliverNativeEmail(env,recipient,message){
 if(!nativeRecipientAllowed(env,recipient))return 'failed';
 try{
  const result=await env.PLAYZA_EMAIL.send({from:{email:FROM,name:'Playza'},to:recipient,subject:message.subject,text:message.text,html:message.html});
  return typeof result?.messageId==='string'&&result.messageId.length>0?'sent':'uncertain';
 }catch(error){
  // The provider does not promise an idempotency key. Retry only a clearly
  // rejected/rate-limited call, never a transport/unknown delivery outcome.
  if(['E_RATE_LIMIT_EXCEEDED','E_DAILY_LIMIT_EXCEEDED','E_EMAIL_SENDING_NOT_READY'].includes(error?.code))return 'retry';
  if(['E_VALIDATION_ERROR','E_SENDER_NOT_VERIFIED','E_SENDER_DOMAIN_NOT_AVAILABLE','E_SENDER_DOMAIN_NOT_CONFIGURED','E_RECIPIENT_NOT_ALLOWED','E_RECIPIENT_PLAN_RESTRICTED','E_RECIPIENT_SUPPRESSED','E_CONTENT_TOO_LARGE','E_ACCOUNT_SUSPENDED'].includes(error?.code))return 'failed';
  return 'uncertain';
 }
}
export async function sendNativePasswordReset(db,env,input,now=Date.now()){
 if(env.PLAYZA_RESET_EMAIL_ENABLED!=='true'||!nativeEmailReady(env))throw new ApiError(503,'EMAIL_NOT_CONFIGURED');
 // QA only sends to the explicitly allowed test recipient, including on errors.
 if(env.PLAYZA_EMAIL_QA_RECIPIENT&&(!validAddress(input.email)||input.email.trim().toLowerCase()!==env.PLAYZA_EMAIL_QA_RECIPIENT.toLowerCase()))return {ok:true};
 const token=Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,'0')).join('');
 const tokenHash=await sha256(token);
 const result=await requestPasswordReset(db,{email:input.email,ipHash:input.ipHash,tokenHash});
 if(result.deliver&&result.recipient&&nativeRecipientAllowed(env,result.recipient)){
  if(await reserveNativeEmailAttempt(db,'reset:'+tokenHash,now)){
   const outcome=await deliverNativeEmail(env,result.recipient,resetEmailMessage(env.PLAYZA_EMAIL_ORIGIN,token));
   if(outcome!=='sent')console.warn('[playza-reset] native delivery',outcome);
  }
 }
 // Never disclose account existence, recipient, token, or delivery outcome.
 return {ok:true};
}
