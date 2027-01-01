import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../cloudflare/auth-preview-worker.mjs';
import {TestD1,TestR2,TEST_KEY,seedAccount,seedGame} from './helpers/runtime-db.mjs';
import {issueSession} from '../cloudflare/runtime/auth.mjs';

async function fixture(){
 const db=new TestD1(),bucket=new TestR2(),a=await seedAccount(db),b=await seedAccount(db);
 const loginA=await issueSession(db,{userId:a.id,verifiedHash:a.encrypted_password}),loginB=await issueSession(db,{userId:b.id,verifiedHash:b.encrypted_password});
 const env={PLAYZA_DB:db,PLAYZA_FILES:bucket,RUNTIME_SERVICE_KEY:TEST_KEY,PLAYZA_PLAYER_RATINGS_ENABLED:'true'};
 return {db,bucket,a,b,loginA,loginB,env};
}
function call(env,path,method='GET',body,token,serviceKey=TEST_KEY){
 const binary=body instanceof Uint8Array;
 return worker.fetch(new Request('https://unit.invalid'+path,{method,headers:{'x-playza-service-key':serviceKey,...(token?{'x-playza-session':token}:{}),...(body?{'content-type':binary?'image/png':'application/json'}:{})},...(body?{body:binary?body:JSON.stringify(body)}:{})}),env);
}
async function add(db,game,account,status='approved',waitlist=0){
 const id=crypto.randomUUID();
 await db.prepare('INSERT INTO friendly_game_participants(id,game_id,member_id,role,player_name,pay_status,is_waitlisted) VALUES (?,?,?,?,?,?,?)').bind(id,game.id,account?.id??null,'player',account?'Player':'Guest',status,waitlist).run();
 return id;
}
const png=Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a76sAAAAASUVORK5CYII=','base64'));
const signedParams=url=>Object.fromEntries(new URL(url,'https://playza.invalid').searchParams.entries());
async function jsonOk(response,status=200){assert.equal(response.status,status);return response.json();}


const rate=(env,token,game,target,level,personalPhoto=true)=>call(env,'/account/player-skill-ratings','POST',{action:'rate',gameId:game.id,targetParticipantId:target,level,personalPhoto},token);
const list=(env,token,game)=>call(env,'/account/player-skill-ratings','POST',{action:'list',gameId:game.id},token);
const admin=(env,token,body)=>call(env,'/account/admin-player-skill-ratings','POST',body,token);
const match=(db,date,overrides={})=>seedGame(db,{game_date:date,duration_hours:2,status:'open',max_players:10,...overrides});
test('rating history: prior level private and prefilled; one vote per pair and sport; moderated latest never resurrects',async()=>{
 const {db,bucket,a,b,loginA,loginB,env}=await fixture();try{
  const c=await seedAccount(db),staff=await seedAccount(db,{email:'mo.dowaik@gmail.com'});
  const lc=await issueSession(db,{userId:c.id,verifiedHash:c.encrypted_password}),ls=await issueSession(db,{userId:staff.id,verifiedHash:staff.encrypted_password});
  const g=await match(db,'2021-01-01'),g2=await match(db,'2021-02-01'),g3=await match(db,'2021-03-01'),g4=await match(db,'2021-04-01',{sport:'basketball'});
  const seatA=await add(db,g,a),seatB=await add(db,g,b),seatC=await add(db,g,c);
  await add(db,g,null);await add(db,g2,a);const seatB2=await add(db,g2,b);await add(db,g3,a);const seatB3=await add(db,g3,b);await add(db,g4,a);const seatB4=await add(db,g4,b);
  assert.equal((await list(env,undefined,g)).status,401);
  assert.equal((await jsonOk(await list(env,loginA.token,g))).photoEligible,false);
  assert.equal((await rate(env,loginA.token,g,seatB,3)).status,403);
  await jsonOk(await call(env,'/account/avatar','PUT',png,loginA.token),201);
  await jsonOk(await call(env,'/account/avatar','PUT',png,lc.token),201);
  const available=await jsonOk(await list(env,loginA.token,g));
  assert.equal(available.photoEligible,true);assert.deepEqual(new Set(available.players.map(x=>x.participantId)),new Set([seatB,seatC]));
  assert.equal((await rate(env,loginA.token,g,seatB,3,false)).status,403);
  assert.equal((await rate(env,loginA.token,g,seatA,3)).status,404);
  for(const level of [0,6,2.5,"3"])assert.equal((await rate(env,loginA.token,g,seatB,level)).status,400);
  assert.deepEqual(await jsonOk(await rate(env,loginA.token,g,seatB,3)),{changed:true,level:3});
  assert.deepEqual(await jsonOk(await rate(env,loginA.token,g,seatB,3)),{changed:false,level:3});
  assert.equal((await rate(env,loginA.token,g,seatB,4)).status,409);
  await db.prepare("UPDATE friendly_games SET status='completed' WHERE id=?").bind(g2.id).run();
  const previous=(await jsonOk(await list(env,loginA.token,g2))).players.find(x=>x.participantId===seatB2);
  assert.equal(previous.previousLevel,3);assert.equal(previous.canChange,true);
  const peerList=await jsonOk(await list(env,loginB.token,g));
  assert.equal(peerList.players.every(x=>x.previousLevel===null),true);
  assert.equal((await jsonOk(await rate(env,loginA.token,g2,seatB2,3))).changed,false);
  assert.equal((await db.prepare('SELECT count(*) n FROM playza_player_skill_ratings').first()).n,1);
  assert.equal((await jsonOk(await rate(env,loginA.token,g2,seatB2,4))).changed,true);
  assert.equal((await jsonOk(await rate(env,lc.token,g,seatB,5))).changed,true);
  const roster=await jsonOk(await call(env,'/public/games','POST',{action:'roster',gameId:g.id}));
  assert.deepEqual(roster.participants.find(x=>x.id===seatB).skill_rating,{level:5,count:2});
  assert.equal(JSON.stringify(roster).includes(a.id),false);assert.equal(JSON.stringify(roster).includes('rater_user_id'),false);
  assert.equal(roster.participants.find(x=>x.is_guest).skill_rating,null);
  assert.equal((await admin(env,loginA.token,{action:'list'})).status,403);
  const mod=await jsonOk(await admin(env,ls.token,{action:'list'}));
  assert.equal(mod.rows.length,3);assert.equal(JSON.stringify(mod).includes(a.id),false);
  const latest=mod.rows.find(x=>x.level===4);
  assert.equal((await admin(env,loginA.token,{action:'revoke',ratingId:latest.id,reason:'test'})).status,403);
  await jsonOk(await admin(env,ls.token,{action:'revoke',ratingId:latest.id,reason:'Invalid assessment'}));
  const moderated=await jsonOk(await call(env,'/public/games','POST',{action:'roster',gameId:g.id}));
  assert.deepEqual(moderated.participants.find(x=>x.id===seatB).skill_rating,{level:5,count:1});
  assert.equal((await jsonOk(await list(env,loginA.token,g3))).players[0].previousLevel,null);
  assert.equal((await rate(env,loginA.token,g2,seatB2,4)).status,409);
  assert.equal((await jsonOk(await rate(env,loginA.token,g3,seatB3,2))).changed,true);
  assert.equal((await jsonOk(await list(env,loginA.token,g4))).players[0].previousLevel,null);
  assert.equal((await jsonOk(await rate(env,loginA.token,g4,seatB4,1))).changed,true);
  const count=await db.prepare('SELECT count(*) n FROM playza_player_skill_ratings').first();assert.equal(count.n,5);

  await db.prepare("INSERT INTO game_waitlist_refund_records(id,participant_id,game_id,member_id,reason) VALUES(?,?,?,?,?)").bind(crypto.randomUUID(),seatB3,g3.id,b.id,'synthetic refund').run();
  const afterRefund=await jsonOk(await call(env,'/public/games','POST',{action:'roster',gameId:g.id}));
  assert.deepEqual(afterRefund.participants.find(x=>x.id===seatB).skill_rating,{level:5,count:1});
  assert.equal((await list(env,loginB.token,g3)).status,404);
  const audit=await db.prepare('SELECT revoked_by,reason FROM playza_player_skill_revocations WHERE rating_id=?').bind(latest.id).first();
  assert.equal(audit.revoked_by,staff.id);assert.equal(audit.reason,'Invalid assessment');
  assert.throws(()=>db.sqlite.exec('DELETE FROM playza_player_skill_revocations'));
  assert.throws(()=>db.sqlite.exec('DELETE FROM playza_player_skill_ratings'));
 }finally{db.close();}
});
test('eligibility rejects future, unpublished, cancelled, pending, waitlisted, guest and non-native photos',async()=>{
 const {db,bucket,a,b,loginA,loginB,env}=await fixture();try{
  const g=await match(db,'2021-01-01'),future=await match(db,'2099-01-01'),cancel=await match(db,'2021-01-02'),unpublished=await match(db,'2021-01-03');
  const seatA=await add(db,g,a),guest=await add(db,g,null),pending=await add(db,g,b,'pending');
  for(const x of [future,cancel,unpublished])await add(db,x,a);
  await db.prepare("UPDATE friendly_games SET status='cancelled' WHERE id=?").bind(cancel.id).run();
  await db.prepare('UPDATE friendly_games SET creation_payment_approved=0 WHERE id=?').bind(unpublished.id).run();
  const c=await seedAccount(db),d=await seedAccount(db),lc=await issueSession(db,{userId:c.id,verifiedHash:c.encrypted_password});
  const wait=await add(db,g,c,'approved'),target=await add(db,g,d);
  await db.prepare('UPDATE friendly_game_participants SET is_waitlisted=1 WHERE id=?').bind(wait).run();
  assert.equal((await list(env,loginA.token,future)).status,409);
  for(const x of [cancel,unpublished])assert.equal((await list(env,loginA.token,x)).status,404);
  assert.equal((await list(env,loginB.token,g)).status,404);assert.equal((await list(env,lc.token,g)).status,404);
  const path=a.id+'/archive.png'; await db.prepare('UPDATE profiles SET avatar_url=?,avatar_is_custom=1 WHERE id=?').bind(path,a.id).run();
  await bucket.put('avatars/'+path,png,{httpMetadata:{contentType:'image/png'},customMetadata:{ownerId:b.id}});
  assert.equal((await jsonOk(await list(env,loginA.token,g))).photoEligible,false);
  await jsonOk(await call(env,'/account/avatar','PUT',png,loginA.token),201);
  for(const x of [guest,pending,wait,seatA])assert.equal((await rate(env,loginA.token,g,x,3)).status,404);
  await jsonOk(await call(env,'/account/profile','PATCH',{avatar_url:null,avatar_id:'char-03',avatar_is_custom:true},loginA.token));
  assert.equal((await rate(env,loginA.token,g,target,3)).status,403);
 }finally{db.close();}
});

import {endOfGame} from '../cloudflare/runtime/player-skill-ratings.mjs';
test('Cairo match-end calculation handles summer, winter, midnight and invalid durations',()=>{
 assert.equal(endOfGame({game_date:'2026-06-01',start_time:'20:00',duration_hours:2}),Date.parse('2026-06-01T19:00:00Z'));
 assert.equal(endOfGame({game_date:'2026-01-01',start_time:'23:00:00',duration_hours:2}),Date.parse('2026-01-01T23:00:00Z'));
 assert.throws(()=>endOfGame({game_date:'2026-01-01',start_time:'20:00',duration_hours:0}));
});

test('paused ratings reject new submissions and suppress public roster scores without changing records',async()=>{
 const {db,env,loginA,a,b}=await fixture();try{
  const g=await match(db,'2021-01-01');await add(db,g,a);const seat=await add(db,g,b);
  await jsonOk(await call(env,'/account/avatar','PUT',png,loginA.token),201);
  assert.equal((await rate(env,loginA.token,g,seat,4)).status,200);
  env.PLAYZA_PLAYER_RATINGS_ENABLED='false';
  assert.equal((await rate(env,loginA.token,g,seat,5)).status,404);
  assert.equal((await list(env,loginA.token,g)).status,404);
  const roster=await jsonOk(await call(env,'/public/games','POST',{action:'roster',gameId:g.id}));
  assert.equal(roster.participants.find(x=>x.id===seat).skill_rating,null);
  assert.equal((await db.prepare('SELECT count(*) n FROM playza_player_skill_ratings').first()).n,1);
 }finally{db.close();}
});
