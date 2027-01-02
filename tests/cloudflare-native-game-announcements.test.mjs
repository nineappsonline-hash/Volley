import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';
import {TestD1,seedAccount,seedGame} from './helpers/runtime-db.mjs';
const migration=f=>readFileSync(new URL('../cloudflare/migrations/'+f,import.meta.url),'utf8');
test('announcements are transactional, scoped, public on first publication and confirmed join only',async()=>{
 const db=new TestD1();try{
 for(const f of ['0028_native_push_registration.sql','0030_native_push_dispatch.sql','0043_native_game_announcements.sql','0044_native_fcm_project_binding.sql','0045_native_push_dispatch_lease.sql'])db.sqlite.exec(migration(f));
 const [host,member,joiner,other,blocked,inactive]=await Promise.all(Array.from({length:6},()=>seedAccount(db)));
 for(const u of [host,member,joiner,other,blocked])await db.prepare('UPDATE profiles SET is_active=1 WHERE id=?').bind(u.id).run();
 await db.prepare('INSERT INTO blocks(id,blocker_id,blocked_id) VALUES(?,?,?)').bind(crypto.randomUUID(),blocked.id,host.id).run();
 const id=()=>crypto.randomUUID();
 const read=async(kind)=>(await db.prepare('SELECT recipient_id FROM playza_native_push_events WHERE kind=?').bind(kind).all()).results.map(r=>r.recipient_id).sort();
 const game=await seedGame(db,{creator_id:host.id,creation_payment_approved:0,max_players:10});
 assert.deepEqual(await read('game_published'),[]);
 await db.prepare('UPDATE friendly_games SET creation_payment_approved=1 WHERE id=?').bind(game.id).run();
 assert.deepEqual(await read('game_published'),[host,member,joiner,other].map(x=>x.id).sort());
 await db.prepare("UPDATE friendly_games SET title='Edited' WHERE id=?").bind(game.id).run();
 await db.prepare('UPDATE friendly_games SET is_public=0 WHERE id=?').bind(game.id).run();
 await db.prepare('UPDATE friendly_games SET is_public=1 WHERE id=?').bind(game.id).run();
 assert.equal((await read('game_published')).length,4);
 await seedGame(db,{creator_id:host.id,is_public:0});
 assert.equal((await read('game_published')).length,4);
 const add=async(u,role,status,wait=0)=>{const p=id();await db.prepare('INSERT INTO friendly_game_participants(id,game_id,member_id,role,pay_status,is_waitlisted,share_amount) VALUES(?,?,?,?,?,?,0)').bind(p,game.id,u.id,role,status,wait).run();return p;};
 await add(host,'organizer','approved');
 const pending=await add(joiner,'player','pending');
 await assert.rejects(()=>add(member,'player','approved',1),/WAITLIST_DISABLED/);
 const waiting=await add(member,'player','pending');
 assert.deepEqual(await read('game_player_joined'),[]);
 await db.prepare("UPDATE friendly_game_participants SET pay_status='approved' WHERE id=?").bind(pending).run();
 assert.deepEqual(await read('game_player_joined'),[host.id]);
 await db.prepare("UPDATE friendly_game_participants SET pay_status='approved' WHERE id=?").bind(waiting).run();
 assert.deepEqual(await read('game_player_joined'),[host.id,host.id,joiner.id].sort());
 const sport=id();await db.prepare("INSERT INTO sports(id,name) VALUES(?, 'volleyball')").bind(sport).run();
 const tour=id();await db.prepare("INSERT INTO tournaments(id,name,sport_id,status,start_date) VALUES(?,'QA',?,'canceled','2099-01-01')").bind(tour,sport).run();assert.deepEqual(await read('tournament_published'),[]);
 await db.prepare("UPDATE tournaments SET status='upcoming' WHERE id=?").bind(tour).run();
 assert.deepEqual(await read('tournament_published'),[host,member,joiner,other,blocked].map(x=>x.id).sort());
 await db.prepare("UPDATE tournaments SET status='in_progress' WHERE id=?").bind(tour).run();assert.equal((await read('tournament_published')).length,5);
 assert.ok(!(await read('tournament_published')).includes(inactive.id));
 const privateAcademy=id();await db.prepare("INSERT INTO academies(id,name,is_public) VALUES(?,'QA private',0)").bind(privateAcademy).run();
 await db.prepare("INSERT INTO tournaments(id,academy_id,name,sport_id,status,start_date) VALUES(?,?,'QA private',?,'upcoming','2099-01-01')").bind(id(),privateAcademy,sport).run();
 assert.equal((await read('tournament_published')).length,5);
 await assert.rejects(()=>db.batch([db.prepare("INSERT INTO tournaments(id,name,sport_id,status,start_date) VALUES(?,'Rollback',?,'upcoming','2099-01-01')").bind(id(),sport),db.prepare("INSERT INTO nonexistent_qa_table VALUES(1)")]));
 assert.equal((await read('tournament_published')).length,5);
 }finally{db.close()}
});

import {issueSession} from '../cloudflare/runtime/auth.mjs';
import {requireSession} from '../cloudflare/runtime/security.mjs';
import {pushRegistration} from '../cloudflare/runtime/push-registration.mjs';
import {dispatchPush} from '../cloudflare/runtime/push-dispatch.mjs';
test('only bound, opted-in devices receive current public alerts; revocation prevents stale delivery',async()=>{
 const db=new TestD1();try{
 for(const f of ['0022_native_academy_operations.sql','0028_native_push_registration.sql','0030_native_push_dispatch.sql','0043_native_game_announcements.sql','0044_native_fcm_project_binding.sql','0045_native_push_dispatch_lease.sql'])db.sqlite.exec(migration(f));
 const [host,a,b]=await Promise.all([seedAccount(db),seedAccount(db),seedAccount(db)]);
 for(const u of [host,a,b])await db.prepare('UPDATE profiles SET is_active=1 WHERE id=?').bind(u.id).run();
 for(const u of [a,b]){const s=await issueSession(db,{userId:u.id,verifiedHash:u.encrypted_password});await pushRegistration(db,await requireSession(db,s.token),{kind:'mobile',action:'register',platform:'android',firebaseProject:'playza-qa-test',token:'QA_'+crypto.randomUUID().replaceAll('-','')},{PLAYZA_FCM_PROJECT_ID:'playza-qa-test'});}
 await db.prepare("INSERT INTO notification_preferences(user_id,push_enabled,games,training,payments,timezone) VALUES(?,1,0,1,1,'Africa/Cairo')").bind(b.id).run();
 // Unbound events cannot starve eligible device deliveries.
 for(let i=0;i<25;i++)await db.prepare("INSERT INTO notifications(id,recipient_id,type,title,body,link,created_at) VALUES(?,?,'game_alert','QA','QA','/games',?)").bind(crypto.randomUUID(),host.id,new Date(Date.now()-2000).toISOString()).run();
 const stale=await seedGame(db,{creator_id:host.id});await db.prepare('UPDATE friendly_games SET is_public=0 WHERE id=?').bind(stale.id).run();
 const live=await seedGame(db,{creator_id:host.id});
 const now=Date.now()+1000,env={PLAYZA_PUSH_DISPATCH_ENABLED:'true',PLAYZA_PUSH_ENABLED_AT:new Date(now-60000).toISOString(),PLAYZA_FCM_PROJECT_ID:'playza-qa-test',PLAYZA_FCM_SERVICE_ACCOUNT:JSON.stringify({project_id:'playza-qa-test',client_email:'qa@playza-qa-test.iam.gserviceaccount.com',private_key:'-----BEGIN PRIVATE KEY-----synthetic-----END PRIVATE KEY-----'})};
 const sent=[],sender=async(kind,device,event)=>{sent.push([device.user_id,event.link]);return 'sent'};
 assert.equal((await dispatchPush(db,env,now,sender)).sent,1);
 assert.deepEqual(sent,[[a.id,'/games/'+live.id]]);
 assert.equal((await dispatchPush(db,env,now,sender)).sent,0);
 }finally{db.close()}
});
