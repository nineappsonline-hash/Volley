import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../cloudflare/auth-preview-worker.mjs';
import {TestD1,seedAccount,seedGame,TEST_KEY} from './helpers/runtime-db.mjs';
const env=db=>({PLAYZA_DB:db,RUNTIME_SERVICE_KEY:TEST_KEY});
async function call(db,path,body,token){
 return worker.fetch(new Request('https://qa.example'+path,{method:'POST',headers:{'content-type':'application/json','x-playza-service-key':TEST_KEY,...(token?{'x-playza-session':token}:{})},body:JSON.stringify(body)}),env(db));
}
async function auth(db,account){const r=await call(db,'/internal/auth/session',{userId:account.id,verifiedHash:account.encrypted_password});return (await r.json()).token;}
test('free participant leaves with sponsor guests and the occupied seat is released',async()=>{
 const db=new TestD1();try{
  const a=await seedAccount(db),b=await seedAccount(db),g=await seedGame(db,{host_pays:1,max_players:2,creator_id:b.id}),token=await auth(db,a);
  const joined=await call(db,'/account/games/join',{gameId:g.id,requestId:crypto.randomUUID(),guests:[{name:'Free Guest'}]},token);
  assert.equal(joined.status,200);assert.equal((await db.prepare("SELECT status FROM friendly_games WHERE id=?").bind(g.id).first()).status,'full');
  const denied=await call(db,'/account/games/leave',{gameId:g.id});assert.equal(denied.status,401);
  const left=await call(db,'/account/games/leave',{gameId:g.id},token);assert.equal(left.status,200);
  assert.equal((await db.prepare('SELECT count(*) n FROM friendly_game_participants').first()).n,0);
  assert.equal((await db.prepare('SELECT status FROM friendly_games WHERE id=?').bind(g.id).first()).status,'open');
  assert.equal((await db.prepare('SELECT count(*) n FROM notifications').first()).n,1);
  assert.equal((await call(db,'/account/games/leave',{gameId:g.id},token)).status,409);
 }finally{db.close();}
});
test('free game leave rejects organizer and paid participants without touching their state',async()=>{
 const db=new TestD1();try{
  const a=await seedAccount(db),token=await auth(db,a),mine=await seedGame(db,{creator_id:a.id});
  assert.equal((await call(db,'/account/games/leave',{gameId:mine.id},token)).status,501);
  const paid=await seedGame(db,{host_pays:0});
  await db.prepare("INSERT INTO friendly_game_participants(id,game_id,member_id,role,pay_status,pay_method,is_waitlisted) VALUES (?,?,?,'player','approved','kashier',0)").bind(crypto.randomUUID(),paid.id,a.id).run();
  assert.equal((await call(db,'/account/games/leave',{gameId:paid.id},token)).status,501);
  assert.equal((await db.prepare('SELECT count(*) n FROM friendly_game_participants').first()).n,1);
 }finally{db.close();}
});
