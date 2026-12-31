import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../cloudflare/auth-preview-worker.mjs';
import {TestD1,TestR2,TEST_KEY,seedAccount,seedGame} from './helpers/runtime-db.mjs';
import {issueSession} from '../cloudflare/runtime/auth.mjs';
test('community block/report actions are account-scoped, private targets denied, staff resolve only',async()=>{
 const db=new TestD1(),env={PLAYZA_DB:db,PLAYZA_FILES:new TestR2(),RUNTIME_SERVICE_KEY:TEST_KEY};
 try{
  const [a,b,c,admin]=await Promise.all([seedAccount(db),seedAccount(db),seedAccount(db),seedAccount(db,{email:'mo.dowaik@gmail.com'})]);
  for(const x of [a,b])await db.prepare("UPDATE profiles SET role='member',community_visible=1 WHERE id=?").bind(x.id).run();
  const [aa,bb,cc,adm]=await Promise.all([a,b,c,admin].map(x=>issueSession(db,{userId:x.id,verifiedHash:x.encrypted_password})));
  const call=(token,input,path='/account/moderation',method='POST')=>worker.fetch(new Request('https://test.invalid'+path,{method,headers:{'x-playza-service-key':TEST_KEY,...(token?{'x-playza-session':token}:{}),...(input?{'content-type':'application/json'}:{})},...(input?{body:JSON.stringify(input)}:{})}),env);
  const ok=async(r)=>{assert.equal(r.status,200);return r.json()};
  assert.equal((await call(null,{action:'blocks'})).status,401);
  assert.equal((await call(aa.token,{action:'block',memberId:c.id})).status,404);
  assert.equal((await call(aa.token,{action:'block',memberId:a.id})).status,400);
  assert.ok((await ok(await call(aa.token,{action:'block',memberId:b.id}))).ok);
  await ok(await call(aa.token,{action:'block',memberId:b.id}));
  const blocks=(await ok(await call(aa.token,{action:'blocks'}))).rows;assert.equal(blocks.length,1);assert.equal(blocks[0].blocked_id,b.id);
  assert.equal((await ok(await call(bb.token,{action:'blocks'}))).rows.length,0);
  const list=(await ok(await call(bb.token,undefined,'/account/community','GET'))).rows;assert.ok(!list.some(r=>r.id===a.id));
  await ok(await call(bb.token,{action:'unblock',memberId:a.id}));assert.equal((await ok(await call(aa.token,{action:'blocks'}))).rows.length,1);
  await ok(await call(aa.token,{action:'unblock',memberId:b.id}));assert.equal((await ok(await call(aa.token,{action:'blocks'}))).rows.length,0);
  const hidden=await seedGame(db,{creator_id:b.id,is_public:0});
  assert.equal((await call(aa.token,{action:'file',targetType:'game',targetId:hidden.id,reason:'Synthetic QA'})).status,404);
  const report={action:'file',targetType:'member',targetId:b.id,reason:'Synthetic QA'};
  const {id}=await ok(await call(aa.token,report));assert.equal((await ok(await call(aa.token,report))).id,id);
  assert.equal((await call(aa.token,{...report,reason:'different'})).status,409);
  assert.equal((await call(bb.token,{action:'reports'})).status,403);
  assert.equal((await call(aa.token,{action:'resolve',reportId:id,status:'resolved'})).status,403);
  const {rows}=await ok(await call(adm.token,{action:'reports'}));assert.equal(rows.length,1);assert.equal(rows[0].reporter_id,a.id);
  await ok(await call(adm.token,{action:'resolve',reportId:id,status:'resolved'}));
  await ok(await call(adm.token,{action:'resolve',reportId:id,status:'resolved'}));
  assert.equal((await call(adm.token,{action:'resolve',reportId:id,status:'dismissed'})).status,409);
 }finally{db.close()}
});
