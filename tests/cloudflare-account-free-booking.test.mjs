import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../cloudflare/auth-preview-worker.mjs';
import {TestD1,seedAccount,seedGame,TEST_KEY} from './helpers/runtime-db.mjs';

const env=db=>({PLAYZA_DB:db,RUNTIME_SERVICE_KEY:TEST_KEY});
const call=(db,path,body={},token)=>worker.fetch(new Request('https://qa.example'+path,{method:'POST',
 headers:{'x-playza-service-key':TEST_KEY,'content-type':'application/json',...(token?{'x-playza-session':token}:{})},body:JSON.stringify(body)}),env(db));
async function authenticate(db,account){const r=await call(db,'/internal/auth/session',{userId:account.id,verifiedHash:account.encrypted_password});assert.equal(r.status,200);return (await r.json()).token;}
test('free friendly-game booking is authenticated, atomic and idempotent',async()=>{
 const db=new TestD1();try{
  const a=await seedAccount(db),b=await seedAccount(db),game=await seedGame(db,{max_players:1,host_pays:1}),input={gameId:game.id,requestId:crypto.randomUUID()};
  const ta=await authenticate(db,a),tb=await authenticate(db,b);
  assert.equal((await call(db,'/account/games/join',input)).status,401);
  const first=await call(db,'/account/games/join',input,ta);assert.equal(first.status,200);
  assert.equal((await (await call(db,'/account/games/join',input,ta)).json()).replayed,true);
  assert.equal((await call(db,'/account/games/join',{...input,requestId:crypto.randomUUID()},tb)).status,409);
  assert.equal((await db.prepare('SELECT count(*) n FROM friendly_game_participants').first()).n,1);
  assert.equal((await db.prepare('SELECT count(*) n FROM playza_runtime_booking_requests').first()).n,1);
 }finally{db.close();}
});
test('paid booking cannot silently create an unpaid booking or fallback',async()=>{
 const db=new TestD1();try{
  const a=await seedAccount(db),game=await seedGame(db,{host_pays:0}),token=await authenticate(db,a);
  const input={gameId:game.id,requestId:crypto.randomUUID()};
  const r=await call(db,'/account/games/join',input,token);
  assert.equal(r.status,501);assert.equal((await r.json()).error,'PAID_BOOKING_NOT_READY');
  assert.equal((await db.prepare('SELECT count(*) n FROM friendly_game_participants').first()).n,0);
  assert.equal((await call(db,'/account/games/join',{...input,memberId:crypto.randomUUID()},token)).status,400);
 }finally{db.close();}
});
