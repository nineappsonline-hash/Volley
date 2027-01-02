import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';
import {TestD1,seedAccount} from './helpers/runtime-db.mjs';import {issueSession,revokeSession} from '../cloudflare/runtime/auth.mjs';
import {pushRegistration} from '../cloudflare/runtime/push-registration.mjs';import {dispatchPush,queueBroadcast,pushAllowed} from '../cloudflare/runtime/push-dispatch.mjs';import {encryptWebPush,b64url,unb64,vapidAuthorization,pushProvider} from '../cloudflare/runtime/push-providers.mjs';
import {sha256,requireSession as validateSession} from '../cloudflare/runtime/security.mjs';
const enc=new TextEncoder(),join=(...parts)=>Buffer.concat(parts.map(p=>Buffer.from(p))),id=()=>crypto.randomUUID();
const hk=async(ikm,salt,info,len)=>crypto.subtle.deriveBits({name:'HKDF',hash:'SHA-256',salt,info},await crypto.subtle.importKey('raw',ikm,'HKDF',false,['deriveBits']),len*8);
test('RFC8291 browser decrypts actual encrypted payload and VAPID signature verifies; provider fake fetch touches only FCM endpoints',async()=>{
 const ua=await crypto.subtle.generateKey({name:'ECDH',namedCurve:'P-256'},true,['deriveBits']),pub=new Uint8Array(await crypto.subtle.exportKey('raw',ua.publicKey)),auth=crypto.getRandomValues(new Uint8Array(16)),payload='{"title":"QA","body":"مرحباً"}';
 const body=await encryptWebPush(payload,b64url(pub),b64url(auth));const salt=body.slice(0,16),rs=new DataView(body.buffer,body.byteOffset+16,4).getUint32(0),len=body[20],as=body.slice(21,21+len),cipher=body.slice(21+len);assert.equal(rs,4096);assert.equal(len,65);
 const shared=await crypto.subtle.deriveBits({name:'ECDH',public:await crypto.subtle.importKey('raw',as,{name:'ECDH',namedCurve:'P-256'},false,[])},ua.privateKey,256);
 const ikm=await hk(shared,auth,join(enc.encode('WebPush: info\0'),pub,as),32),cek=await hk(ikm,salt,enc.encode('Content-Encoding: aes128gcm\0'),16),nonce=await hk(ikm,salt,enc.encode('Content-Encoding: nonce\0'),12);
 const plaintext=new Uint8Array(await crypto.subtle.decrypt({name:'AES-GCM',iv:nonce},await crypto.subtle.importKey('raw',cek,'AES-GCM',false,['decrypt']),cipher));assert.equal(plaintext.at(-1),2);assert.equal(new TextDecoder().decode(plaintext.slice(0,-1)),payload);
 const vapid=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify']),jwk=await crypto.subtle.exportKey('jwk',vapid.privateKey),raw=await crypto.subtle.exportKey('raw',vapid.publicKey);
 const authHeader=await vapidAuthorization('https://fcm.googleapis.com/fcm/send/qa',{PLAYZA_VAPID_PUBLIC_KEY:b64url(raw),PLAYZA_VAPID_PRIVATE_KEY:jwk.d,PLAYZA_VAPID_SUBJECT:'mailto:qa@example.test'});
 const token=authHeader.match(/t=([^,]+)/)[1].split('.');assert.equal(JSON.parse(new TextDecoder().decode(unb64(token[1]))).aud,'https://fcm.googleapis.com');assert.ok(await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},vapid.publicKey,unb64(token[2]),enc.encode(token.slice(0,2).join('.'))));
 const rsa=await crypto.subtle.generateKey({name:'RSASSA-PKCS1-v1_5',modulusLength:2048,publicExponent:Uint8Array.of(1,0,1),hash:'SHA-256'},true,['sign','verify']),pem='-----BEGIN PRIVATE KEY-----\n'+Buffer.from(await crypto.subtle.exportKey('pkcs8',rsa.privateKey)).toString('base64')+'\n-----END PRIVATE KEY-----';
 const calls=[],fake=async(url,init)=>{calls.push({url,init});if(calls.length===1)return Response.json({access_token:'synthetic',expires_in:3600});return Response.json({name:'synthetic-message'});};
 const send=pushProvider({PLAYZA_FCM_PROJECT_ID:'playza-qa-test',PLAYZA_FCM_SERVICE_ACCOUNT:JSON.stringify({project_id:'playza-qa-test',client_email:'qa@playza-qa-test.iam.gserviceaccount.com',private_key:pem})},fake);
 assert.equal(await send('mobile',{token:'synthetic-token',firebase_project:'playza-qa-test'},{id:id(),kind:'game_alert',title:'QA',body:'QA',link:'//bad.example'}),'sent');assert.deepEqual(calls.map(x=>x.url),['https://oauth2.googleapis.com/token','https://fcm.googleapis.com/v1/projects/playza-qa-test/messages:send']);assert.equal(JSON.parse(calls[1].init.body).message.data.url,'https://playza.life/community');
 await assert.rejects(()=>send('mobile',{token:'old-token',firebase_project:'playza-78d7b'},{id:id(),kind:'game_alert',title:'QA',body:'QA'}),/FCM_PROJECT_MISMATCH/);assert.equal(calls.length,2);
});
test('dispatch sends only recent events to still-bound active sessions, preference and quiet hours, no repeat; broadcast scoped and idempotent',async()=>{
 const db=new TestD1();try{
 for(const f of ['0022_native_academy_operations.sql','0028_native_push_registration.sql','0030_native_push_dispatch.sql','0044_native_fcm_project_binding.sql','0045_native_push_dispatch_lease.sql'])db.sqlite.exec(readFileSync(new URL('../cloudflare/migrations/'+f,import.meta.url),'utf8'));
 const [a,b,admin]=await Promise.all([seedAccount(db),seedAccount(db),seedAccount(db,{email:'mo.dowaik@gmail.com'})]);for(const u of [a,b,admin])await db.prepare('UPDATE profiles SET is_active=1 WHERE id=?').bind(u.id).run();
 const sessions=await Promise.all([a,b,admin].map(u=>issueSession(db,{userId:u.id,verifiedHash:u.encrypted_password})));const [as,bs,ads]=await Promise.all(sessions.map(x=>validateSession(db,x.token)));
 const input={kind:'mobile',action:'register',platform:'android',firebaseProject:'playza-qa-test',token:'QA_'+id().replaceAll('-','')};
 const projectEnv={PLAYZA_FCM_PROJECT_ID:'playza-qa-test'};
 await pushRegistration(db,as,input,projectEnv);await pushRegistration(db,bs,{...input,token:'QA_'+id().replaceAll('-','')},projectEnv);
 const oldToken='QA_old_'+id().replaceAll('-',''),wrongToken='QA_wrong_'+id().replaceAll('-','');
 const oldAt=new Date(Date.now()-10000).toISOString();
 for(const [token,project] of [[oldToken,null],[wrongToken,'playza-78d7b']]){
  await db.prepare('INSERT INTO mobile_push_tokens(token,user_id,platform,updated_at,firebase_project) VALUES(?,?,?,?,?)').bind(token,a.id,'android',oldAt,project).run();
  await db.prepare("INSERT INTO playza_native_push_sessions(kind,device_key,user_id,session_hash,updated_at,firebase_project) VALUES('mobile',?,?,?,?,?)").bind(await sha256(token),a.id,as.hash,oldAt,project).run();
 }
 const now=Date.now()+1000,ts=new Date(now).toISOString(),env={PLAYZA_PUSH_DISPATCH_ENABLED:'true',PLAYZA_PUSH_ENABLED_AT:new Date(now-60000).toISOString(),PLAYZA_FCM_PROJECT_ID:'playza-qa-test',PLAYZA_FCM_SERVICE_ACCOUNT:JSON.stringify({project_id:'playza-qa-test',client_email:'qa@playza-qa-test.iam.gserviceaccount.com',private_key:'-----BEGIN PRIVATE KEY-----synthetic-----END PRIVATE KEY-----'})};
 await db.prepare('INSERT INTO notification_preferences(user_id,push_enabled,games,training,payments,timezone) VALUES(?,0,1,1,1,\'Africa/Cairo\')').bind(b.id).run();
 for(const [u,t] of [[a,ts],[b,ts],[a,new Date(now-24*3600000).toISOString()]])await db.prepare("INSERT INTO notifications(id,recipient_id,type,title,body,link,created_at) VALUES(?,?,'game_alert','QA','QA','/games',?)").bind(id(),u.id,t).run();
 const sent=[];const sender=async(k,device,event)=>{sent.push({k,id:event.id,user:device.user_id,project:device.firebase_project});return 'sent'};
 assert.equal((await dispatchPush(db,{},now,sender)).disabled,true);
 assert.equal((await dispatchPush(db,{...env,PLAYZA_FCM_SERVICE_ACCOUNT:JSON.stringify({project_id:'playza-qa-test'})},now,sender)).disabled,true);
 assert.equal((await dispatchPush(db,{...env,PLAYZA_FCM_PROJECT_ID:undefined},now,sender)).disabled,true);
 assert.equal((await dispatchPush(db,{...env,PLAYZA_FCM_SERVICE_ACCOUNT:JSON.stringify({project_id:'wrong-project'})},now,sender)).disabled,true);
 const r=await dispatchPush(db,env,now,sender);assert.equal(r.sent,1);assert.equal(sent[0].user,a.id);assert.equal(sent[0].project,'playza-qa-test');assert.equal((await dispatchPush(db,env,now,sender)).sent,0);
 assert.equal(pushAllowed({push_enabled:1,quiet_start:22,quiet_end:7,timezone:'Africa/Cairo'},'game_alert',Date.parse('2026-12-31T22:00:00Z')),false);
 const bc={requestId:id(),title:'QA broadcast',body:'test',link:'/community'};
 await assert.rejects(()=>queueBroadcast(db,as,bc,env,now),/ADMIN_REQUIRED/);
 const result=await queueBroadcast(db,ads,bc,env,now);assert.equal(result.queued,1);assert.equal((await queueBroadcast(db,ads,bc,env,now)).queued,1);await assert.rejects(()=>queueBroadcast(db,ads,{...bc,title:'changed'},env,now),/REQUEST_ID_REUSED/);
 await revokeSession(db,as);assert.equal((await dispatchPush(db,env,now,sender)).sent,0);assert.equal(sent.length,1); assert.equal((await db.prepare('SELECT count(*) n FROM mobile_push_tokens WHERE token IN (?,?)').bind(oldToken,wrongToken).first()).n,2);
 }finally{db.close()}
});

import {fiveMinuteCronTick} from '../cloudflare/auth-preview-worker.mjs';
test('minute cron keeps five-minute ancillary cadence',()=>{
 for(let i=0;i<60;i++)assert.equal(fiveMinuteCronTick({scheduledTime:Date.UTC(2027,0,1,0,i),cron:'* * * * *'}),i%5===0);
 assert.equal(fiveMinuteCronTick({}),false);
});
test('75 eligible devices drain over minute batches, lock suppresses overlapping runs, expired events never send',async()=>{
 const db=new TestD1();try{
 for(const f of ['0028_native_push_registration.sql','0030_native_push_dispatch.sql','0044_native_fcm_project_binding.sql','0045_native_push_dispatch_lease.sql'])db.sqlite.exec(readFileSync(new URL('../cloudflare/migrations/'+f,import.meta.url),'utf8'));
 const project='playza-qa-test',env={PLAYZA_FCM_PROJECT_ID:project,PLAYZA_FCM_SERVICE_ACCOUNT:JSON.stringify({project_id:project,client_email:'qa@playza-qa-test.iam.gserviceaccount.com',private_key:'-----BEGIN PRIVATE KEY-----synthetic-----END PRIVATE KEY-----'}),PLAYZA_PUSH_DISPATCH_ENABLED:'true',PLAYZA_PUSH_ENABLED_AT:new Date(Date.now()-30*60000).toISOString()};
 const users=[];
 for(let i=0;i<75;i++){
  const u=await seedAccount(db);users.push(u.id);
  await db.prepare('UPDATE profiles SET is_active=1 WHERE id=?').bind(u.id).run();
  const s=await validateSession(db,(await issueSession(db,{userId:u.id,verifiedHash:u.encrypted_password})).token);
  const r=await pushRegistration(db,s,{kind:'mobile',action:'register',platform:'android',firebaseProject:project,token:'QA_'+id().replaceAll('-','')},env);assert.equal(r.registered,true);
 }
 const now=Date.now()+1000,ts=new Date(now).toISOString(),expired='ex-'+id();
 await db.prepare("INSERT INTO notifications(id,recipient_id,type,title,body,link,created_at) VALUES(?,?,'game_alert','Stale','Stale','/games',?)").bind(expired,users[0],new Date(now-16*60000).toISOString()).run();
 for(const u of users)await db.prepare("INSERT INTO notifications(id,recipient_id,type,title,body,link,created_at) VALUES(?,?,'game_alert','QA','QA','/games',?)").bind(id(),u,ts).run();
 const sent=new Set();let overlap=false;const sender=async(kind,device,event)=>{
  assert.ok(!sent.has(device.user_id));assert.notEqual(event.id,expired);sent.add(device.user_id);
  if(!overlap){overlap=true;assert.deepEqual(await dispatchPush(db,env,now,()=>assert.fail('overlap attempted send')),{busy:true,sent:0,failed:0})}
  return 'sent';
 };
 assert.equal((await dispatchPush(db,env,now,sender)).sent,50);
 assert.equal((await dispatchPush(db,env,now+60000,sender)).sent,25);
 assert.equal((await dispatchPush(db,env,now+120000,sender)).sent,0);
 assert.equal(sent.size,75);
 assert.equal((await db.prepare('SELECT status FROM playza_native_push_events WHERE id=?').bind(expired).first()).status,'expired');
 assert.equal((await db.prepare('SELECT count(*) n FROM playza_native_push_dispatch_lock').first()).n,0);
 }finally{db.close()}
});
