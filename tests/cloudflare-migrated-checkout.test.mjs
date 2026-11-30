import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../cloudflare/auth-preview-worker.mjs';
import {TestD1,seedAccount,seedGame,TEST_KEY} from './helpers/runtime-db.mjs';
const env=db=>({PLAYZA_DB:db,RUNTIME_SERVICE_KEY:TEST_KEY});
async function call(db,path,body,token){
 return worker.fetch(new Request('https://qa.invalid'+path,{method:'POST',
  headers:{'x-playza-service-key':TEST_KEY,'content-type':'application/json',...(token?{'x-playza-session':token}:{})},body:JSON.stringify(body)}),env(db));
}
async function login(db,a){const res=await call(db,'/internal/auth/session',{userId:a.id,verifiedHash:a.encrypted_password});assert.equal(res.status,200);return (await res.json()).token;}
test('migrated checkout creates test-only order and settles signed-server event idempotently',async()=>{
 const db=new TestD1();try{
  const a=await seedAccount(db),g=await seedGame(db,{host_pays:0,share_price:100,max_players:2}),token=await login(db,a);
  const body={gameId:g.id,requestId:crypto.randomUUID(),guests:[{name:'Guest'}]};
  assert.equal((await call(db,'/account/checkout',body)).status,401);
  const checkout=await call(db,'/account/checkout',body,token);
  assert.equal(checkout.status,200);const order=await checkout.json();
  assert.equal(order.mode,'test');assert.equal(order.amount,200);
  const again=await call(db,'/account/checkout',body,token);
  assert.equal(again.status,200);assert.equal((await again.json()).id,order.id);
  const bad=await call(db,'/internal/payments/settle',{orderId:order.id,transactionId:'QA-ONE',amount:199,currency:'EGP',mode:'test'});
  assert.equal(bad.status,409);
  const payment={orderId:order.id,transactionId:'QA-ONE',amount:200,currency:'EGP',mode:'test'};
  const settled=await call(db,'/internal/payments/settle',payment);assert.equal(settled.status,200);
  assert.equal((await settled.json()).status,'paid');
  assert.equal((await call(db,'/internal/payments/settle',payment)).status,200);
  assert.equal((await db.prepare("SELECT count(*) n FROM friendly_game_participants WHERE pay_status='approved'").first()).n,2);
  assert.equal((await db.prepare("SELECT count(*) n FROM kashier_orders WHERE mode='test'").first()).n,1);
 }finally{db.close();}
});
test('migrated checkout refuses to settle a live-mode transaction',async()=>{
 const db=new TestD1();try{
  const r=await call(db,'/internal/payments/settle',{orderId:crypto.randomUUID(),transactionId:'LIVE',amount:100,currency:'EGP',mode:'live'});
  assert.equal(r.status,400);
 }finally{db.close();}
});
