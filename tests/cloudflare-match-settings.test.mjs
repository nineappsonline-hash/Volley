import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import worker from '../cloudflare/auth-preview-worker.mjs';
import {TestD1,TestR2,TEST_KEY,seedAccount,seedGame} from './helpers/runtime-db.mjs';
import {issueSession} from '../cloudflare/runtime/auth.mjs';
const id=()=>crypto.randomUUID();
test('native match visibility, capacity, reminders, score, scoped recruitment and cooldown',async()=>{
 const db=new TestD1(),env={PLAYZA_DB:db,PLAYZA_FILES:new TestR2(),RUNTIME_SERVICE_KEY:TEST_KEY,PLAYZA_NATIVE_MATCH_ENABLED:'true',PLAYZA_WALLET_PREVIEW_ENABLED:'true'};
 try{
 db.sqlite.exec(readFileSync(new URL('../cloudflare/migrations/0019_native_match_settings.sql',import.meta.url),'utf8'));
 const [owner,player,fan,blocked,uninterested,admin]=await Promise.all([seedAccount(db),seedAccount(db),seedAccount(db),seedAccount(db),seedAccount(db),seedAccount(db,{email:'mo.dowaik@gmail.com'})]);
 const [os,ps,fs,bs,us,as]=await Promise.all([owner,player,fan,blocked,uninterested,admin].map(x=>issueSession(db,{userId:x.id,verifiedHash:x.encrypted_password})));
 for(const x of [player,fan,blocked,uninterested]) await db.prepare("UPDATE profiles SET role='member',is_active=1,notify_game_alerts=1,interested_sports=?,availability_days='[]' WHERE id=?").bind(x===uninterested?'["Tennis"]':'["Volleyball"]',x.id).run();
 await db.prepare('INSERT INTO blocks(id,blocker_id,blocked_id) VALUES(?,?,?)').bind(id(),blocked.id,owner.id).run();
 const g=await seedGame(db,{creator_id:owner.id,max_players:4,min_players:2,is_public:1,invite_code:'OWNER-TEST',sport:'volleyball'});
 for(const x of [owner,player])await db.prepare("INSERT INTO friendly_game_participants(id,game_id,member_id,is_waitlisted,pay_status) VALUES(?,?,?,0,'approved')").bind(id(),g.id,x.id).run();
 const req=(s,input)=>worker.fetch(new Request('https://test.invalid/account/match-settings',{method:'POST',headers:{'x-playza-service-key':TEST_KEY,'x-playza-session':s.token,'content-type':'application/json'},body:JSON.stringify({gameId:g.id,...input})}),env);
 const check=async(r,status=200)=>{assert.equal(r.status,status,await r.clone().text());return r.json()};
 await check(await req(ps,{action:'visibility',isPublic:false}),404);
 await check(await req(os,{action:'visibility',isPublic:false}));assert.equal((await db.prepare('SELECT invite_code FROM friendly_games WHERE id=?').bind(g.id).first()).invite_code,'OWNER-TEST');
 await check(await req(os,{action:'recruit'}),409);
 await check(await req(as,{action:'visibility',isPublic:true}));
 await check(await req(os,{action:'capacity',maxPlayers:1}),400);await check(await req(os,{action:'capacity',maxPlayers:2}));assert.equal((await db.prepare('SELECT status FROM friendly_games WHERE id=?').bind(g.id).first()).status,'full');
 await check(await req(os,{action:'capacity',maxPlayers:4}));await check(await req(ps,{action:'reminder',enabled:true}));await check(await req(fs,{action:'reminder',enabled:true}),404);
 assert.equal((await db.prepare('SELECT kickoff_remind_opt_in FROM friendly_game_participants WHERE game_id=? AND member_id=?').bind(g.id,player.id).first()).kickoff_remind_opt_in,1);
 await check(await req(as,{action:'recruit'}),403);
 const alert=await check(await req(os,{action:'recruit'}));assert.equal(alert.sent,1);
 assert.equal((await db.prepare("SELECT recipient_id FROM notifications WHERE type='game_alert'").first()).recipient_id,fan.id);
 await check(await req(os,{action:'recruit'}),409);
 await check(await req(os,{action:'score',resultA:3,resultB:2}),409);
 await db.prepare("UPDATE friendly_games SET game_date='2000-01-01',duration_hours=1 WHERE id=?").bind(g.id).run();
 await check(await req(ps,{action:'score',resultA:3,resultB:2}),404);
 await check(await req(os,{action:'score',resultA:3,resultB:2}));assert.ok((await check(await req(os,{action:'score',resultA:3,resultB:2}))).replayed);
 assert.equal((await db.prepare("SELECT count(*) n FROM friendly_game_messages WHERE game_id=? AND is_pinned=1").bind(g.id).first()).n,1);
 assert.equal((await db.prepare("SELECT count(*) n FROM notifications WHERE type='game_result'").first()).n,2);
 assert.equal((await db.prepare("SELECT status FROM friendly_games WHERE id=?").bind(g.id).first()).status,'completed');
 }finally{db.close()}
});
