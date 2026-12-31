import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';
import {TestD1,TestR2,seedAccount,seedGame,TEST_KEY,seedReceiptProvenance} from './helpers/runtime-db.mjs';
import worker from '../cloudflare/auth-preview-worker.mjs';
import {issueSession} from '../cloudflare/runtime/auth.mjs';import {sha256} from '../cloudflare/runtime/security.mjs';
const id=()=>crypto.randomUUID();
test('platform records read is administrator scoped; member editing, bans, receipt bytes and sports settings preserve boundaries',async()=>{
 const db=new TestD1(),bucket=new TestR2(),env={PLAYZA_DB:db,PLAYZA_FILES:bucket,RUNTIME_SERVICE_KEY:TEST_KEY};
 try{
 db.sqlite.exec(readFileSync(new URL('../cloudflare/migrations/0025_native_venue_management.sql',import.meta.url),'utf8'));
 const [admin,member,outsider]=await Promise.all([seedAccount(db,{email:'mo.dowaik@gmail.com'}),seedAccount(db),seedAccount(db)]);
 const [as,ms,xs]=await Promise.all([admin,member,outsider].map(u=>issueSession(db,{userId:u.id,verifiedHash:u.encrypted_password})));
 const academy=id(),sport=id(),venue=id(),session=id(),attendance=id();await db.prepare("INSERT INTO academies(id,name,slug,is_public,calendar_token) VALUES(?,'QA','qa',1,'private')").bind(academy).run();
 await db.prepare('UPDATE profiles SET role=\'member\',academy_id=?,is_active=1 WHERE id=?').bind(academy,member.id).run();
 await db.prepare("INSERT INTO sports(id,academy_id,name) VALUES(?,?,'Volleyball')").bind(sport,academy).run();
 await db.prepare("INSERT INTO venues(id,name,sport_id,academy_id,approval_status,photos,working_hours,unavailable_slots,blocked_dates,court_availability,court_count) VALUES(?,'QA Court',?,?,'approved','[]','[]','[]','[]','[]',1)").bind(venue,sport,academy).run();
 await db.prepare("INSERT INTO training_sessions(id,date,time,academy_id,status) VALUES(?,'2000-01-01','18:00:00',?,'scheduled')").bind(session,academy).run();
 await db.prepare('INSERT INTO attendance(id,session_id,member_id,is_present) VALUES(?,?,?,0)').bind(attendance,session,member.id).run();
 const game=await seedGame(db,{creator_id:member.id,playground_id:venue});
 const participant=id(),guest=id(),key='runtime/game-fee-receipts/'+member.id+'/qa.png',png=Uint8Array.from([137,80,78,71,13,10,26,10,1,2,3]);await bucket.put(key,png,{});
 await db.prepare('INSERT INTO playza_runtime_uploads(object_key,owner_id,content_type,byte_length,created_at) VALUES(?,?,?,?,?)').bind(key,member.id,'image/png',png.length,'2026-12-31').run();await db.prepare('INSERT INTO playza_runtime_receipt_hashes(object_key,owner_id,sha256) VALUES(?,?,?)').bind(key,member.id,await sha256(png)).run();
 await db.prepare("INSERT INTO friendly_game_participants(id,game_id,member_id,role,is_waitlisted,pay_status,pay_receipt_url,share_amount) VALUES(?,?,?,'player',0,'pending',?,100)").bind(participant,game.id,member.id,key).run();
 await db.prepare("INSERT INTO friendly_game_participants(id,game_id,sponsor_participant_id,role,is_waitlisted,pay_status,share_amount) VALUES(?,?,?,'player',0,'pending',0)").bind(guest,game.id,participant).run();
 const req=(s,input)=>worker.fetch(new Request('https://test.invalid/account/platform-records',{method:'POST',headers:{'x-playza-service-key':TEST_KEY,'x-playza-session':s.token,'content-type':'application/json'},body:JSON.stringify(input)}),env);
 const read=async(r,status=200)=>{assert.equal(r.status,status,await r.clone().text());return r.json()};
 await read(await req(ms,{action:'records'}),403);const records=await read(await req(as,{action:'records'}));assert.equal(records.profiles.find(x=>x.id===member.id).account_email,member.email);assert.equal(records.academies[0].calendar_token,null);assert.equal(records.venues[0].photos.length,0);assert.equal(records.friendly_game_participants.length,2);
 await read(await req(xs,{action:'participant-receipt',id:participant}),403);for(const pid of [participant,guest]){const r=await req(as,{action:'participant-receipt',id:pid});assert.equal(r.status,200);assert.deepEqual(new Uint8Array(await r.arrayBuffer()),png);}
 await bucket.put(key,Uint8Array.from([1,2,3]),{});await read(await req(as,{action:'participant-receipt',id:participant}),409);
 const detail={action:'member_details',id:member.id,name:'Corrected',nickname:null,phone:null,gender:'male',birth_date:'2000-01-01',country:'Egypt',bio:null,join_date:null,is_active:true,member_plan:'free',premium_expires_at:null};
 await read(await req(ms,detail),403);await read(await req(as,detail));assert.equal((await db.prepare('SELECT name FROM profiles WHERE id=?').bind(member.id).first()).name,'Corrected');
 await read(await req(as,{action:'member_attendance',id:member.id,attendance_id:attendance,is_present:true}));assert.equal((await db.prepare('SELECT is_present FROM attendance WHERE id=?').bind(attendance).first()).is_present,1);
 await read(await req(as,{action:'block',id:member.id,blocked:true}));await read(await req(ms,{action:'records'}),401);await read(await req(as,{action:'block',id:member.id,blocked:false}));assert.equal(JSON.parse((await db.prepare('SELECT record_json FROM _playza_auth_users WHERE id=?').bind(member.id).first()).record_json).banned_until,null);
 await read(await req(as,{action:'venue',id:venue,requestId:id(),name:'QA Updated',contact_person:'QA Contact'}));assert.equal((await db.prepare('SELECT contact_person FROM venues WHERE id=?').bind(venue).first()).contact_person,'QA Contact');
 await read(await req(as,{action:'venue',id:venue,requestId:id(),academy_id:null,name:'Should fail due to existing match'}),409);
 await read(await req(as,{action:'sport_setting',sport:'Volleyball',min_players:6}));assert.equal((await db.prepare('SELECT min_players FROM sport_settings WHERE sport=\'Volleyball\'').first()).min_players,6);
 await read(await req(as,{action:'delete',id:member.id,confirmation:member.email}),409);
 await read(await req(as,{action:'delete_venue',id:venue,confirmation:'QA Updated'}),409);
 }finally{db.close()}
});
