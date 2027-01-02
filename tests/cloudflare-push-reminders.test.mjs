import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';
import worker from '../cloudflare/auth-preview-worker.mjs';import {generateReminders} from '../cloudflare/runtime/reminders.mjs';import {TestD1,TestR2,TEST_KEY,seedAccount,seedGame} from './helpers/runtime-db.mjs';import {issueSession,revokeSession} from '../cloudflare/runtime/auth.mjs';
const id=()=>crypto.randomUUID();
function migrate(db,...files){for(const f of files)db.sqlite.exec(readFileSync(new URL('../cloudflare/migrations/'+f,import.meta.url),'utf8'));}
test('push subscription scoped to device and active account session, no configured provider or external sends',async()=>{
 const db=new TestD1(),env={PLAYZA_DB:db,PLAYZA_FILES:new TestR2(),RUNTIME_SERVICE_KEY:TEST_KEY};try{
 migrate(db,'0028_native_push_registration.sql','0044_native_fcm_project_binding.sql');const [a,b]=await Promise.all([seedAccount(db),seedAccount(db)]);
 const [as,bs]=await Promise.all([a,b].map(x=>issueSession(db,{userId:x.id,verifiedHash:x.encrypted_password})));
 const p256dh=Buffer.concat([Buffer.from([4]),Buffer.alloc(64,1)]).toString('base64url'),auth=Buffer.alloc(16,2).toString('base64url');
 const input={action:'register',kind:'web',endpoint:'https://fcm.googleapis.com/fcm/send/QA-synthetic',p256dh,auth};
 const req=(s,b)=>worker.fetch(new Request('https://test.invalid/account/push-registration',{method:'POST',headers:{'x-playza-service-key':TEST_KEY,'x-playza-session':s.token,'content-type':'application/json'},body:JSON.stringify(b)}),env);
 const read=async(r,status=200)=>{assert.equal(r.status,status,await r.clone().text());return r.json()};
 await read(await req(as,{...input,endpoint:'https://evil.example.test/secret'}),400);await read(await req(as,{...input,p256dh:'bad'}),400);
 assert.deepEqual(await read(await req(as,input)),{registered:true,deliveryConfigured:false});
 assert.equal((await read(await req(bs,{...input,action:'status'}))).registered,false);
 await read(await req(bs,{...input,action:'remove'}));assert.equal((await read(await req(as,{...input,action:'status'}))).registered,true);
 await read(await req(bs,input));assert.equal((await read(await req(as,{...input,action:'status'}))).registered,false);
 const mobile={action:'register',kind:'mobile',token:'synthetic_qa_fcm_token_1234567890',platform:'android',firebaseProject:'playza-qa-test'};
 assert.equal((await read(await req(bs,mobile))).reason,'MOBILE_PROJECT_NOT_CONFIGURED');
 env.PLAYZA_FCM_PROJECT_ID='playza-qa-test';
 const oldToken='synthetic_legacy_fcm_token_1234567890';
 await db.prepare("INSERT INTO mobile_push_tokens(token,user_id,platform,updated_at) VALUES(?,?,?,?)").bind(oldToken,b.id,'android',new Date().toISOString()).run();
 assert.equal((await read(await req(bs,{...mobile,firebaseProject:undefined}))).reason,'MOBILE_PROJECT_MISMATCH');
 assert.equal((await read(await req(bs,{...mobile,firebaseProject:'playza-78d7b'}))).reason,'MOBILE_PROJECT_MISMATCH');
 assert.equal((await read(await req(bs,{...mobile,token:oldToken}))).reason,'MOBILE_TOKEN_PROJECT_MISMATCH');
 assert.equal((await db.prepare('SELECT count(*) n FROM mobile_push_tokens WHERE token=? AND firebase_project IS NULL').bind(oldToken).first()).n,1);
 await read(await req(bs,mobile));assert.equal((await read(await req(bs,{...mobile,action:'status'}))).registered,true);
 await read(await req(bs,{...mobile,action:'remove'}));assert.equal((await read(await req(bs,{...mobile,action:'status'}))).registered,false);
 await read(await worker.fetch(new Request('https://test.invalid/logout',{method:'POST',headers:{'x-playza-service-key':TEST_KEY,'x-playza-session':bs.token}}),env));
 await read(await req(bs,{...input,action:'status'}),401);
 assert.equal((await db.prepare("SELECT count(*) n FROM playza_native_push_sessions p JOIN playza_runtime_sessions s ON p.session_hash=s.token_hash AND p.user_id=s.user_id WHERE s.revoked_at IS NULL").first()).n,0);
 }finally{db.close()}
});
test('Cairo upcoming reminders honor opt-in, approved bookings, preferences and replay; no external delivery',async()=>{
 const db=new TestD1();try{
 migrate(db,'0022_native_academy_operations.sql','0029_native_reminders.sql');
 const now=Date.parse('2099-01-01T14:00:00Z'),[a,b,c]=await Promise.all([seedAccount(db),seedAccount(db),seedAccount(db)]);
 for(const x of [a,b,c])await db.prepare('UPDATE profiles SET is_active=1 WHERE id=?').bind(x.id).run();
 await db.prepare("INSERT INTO notification_preferences(user_id,games,training,payments,push_enabled,timezone) VALUES(?,0,0,1,0,'Africa/Cairo')").bind(c.id).run();
 const g=await seedGame(db,{creator_id:a.id,game_date:'2099-01-01',start_time:'17:00:00',max_players:10,creation_payment_approved:1});
 for(const [x,opt,status] of [[a,1,'approved'],[b,0,'approved'],[c,1,'approved']])await db.prepare("INSERT INTO friendly_game_participants(id,game_id,member_id,role,is_waitlisted,kickoff_remind_opt_in,pay_status) VALUES(?,?,?,'player',0,?,?)").bind(id(),g.id,x.id,opt,status).run();
 const training=id(),booking=id(),program=id();
 await db.prepare("INSERT INTO training_sessions(id,date,time,status) VALUES(?,'2099-01-01','19:00:00','scheduled')").bind(training).run();
 await db.prepare("INSERT INTO session_bookings(id,session_id,member_id,status) VALUES(?,?,?,'confirmed')").bind(id(),training,a.id).run();
 await db.prepare("INSERT INTO academy_training_programs(id,name) VALUES(?,'QA Program')").bind(program).run();
 await db.prepare("INSERT INTO academy_training_bookings(id,program_id,member_id,kind,status,amount) VALUES(?,?,?,'monthly','approved',100)").bind(booking,program,a.id).run();
 await db.prepare("INSERT INTO academy_training_booking_sessions(booking_id,program_id,session_date,starts_at,ends_at,court_number) VALUES(?,?,'2099-01-01','19:00:00','20:00:00',1)").bind(booking,program).run();
 const result=await generateReminders(db,now);assert.equal(result.reminders,3);assert.equal(result.skipped,1);assert.equal(result.conflicts,0);
 assert.equal((await generateReminders(db,now)).reminders,0);
 assert.equal((await db.prepare('SELECT count(*) n FROM notifications WHERE recipient_id=?').bind(a.id).first()).n,3);assert.equal((await db.prepare('SELECT count(*) n FROM notifications WHERE recipient_id IN (?,?)').bind(b.id,c.id).first()).n,0);
 assert.equal((await db.prepare('SELECT count(*) n FROM friendly_game_participants WHERE kickoff_reminded_at IS NOT NULL').first()).n,2);
 }finally{db.close()}
});
