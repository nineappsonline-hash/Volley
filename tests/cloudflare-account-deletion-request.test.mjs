import test from 'node:test';import assert from 'node:assert/strict';
import {TestD1,TestR2,seedAccount,TEST_KEY} from './helpers/runtime-db.mjs';
import {issueSession} from '../cloudflare/runtime/auth.mjs';import worker from '../cloudflare/auth-preview-worker.mjs';
test('deletion request is confirmed, scoped, idempotent, visible to admin and not a destructive operation',async()=>{
 const db=new TestD1(),env={PLAYZA_DB:db,PLAYZA_FILES:new TestR2(),RUNTIME_SERVICE_KEY:TEST_KEY};try{
  const a=await seedAccount(db),b=await seedAccount(db),admin=await seedAccount(db,{email:'mo.dowaik@gmail.com'});
  const [sa,sb,staff]=await Promise.all([a,b,admin].map(v=>issueSession(db,{userId:v.id,verifiedHash:v.encrypted_password})));
  const req=(path,s,input)=>worker.fetch(new Request('https://test.invalid'+path,{method:'POST',headers:{'x-playza-service-key':TEST_KEY,'content-type':'application/json',...(s?{'x-playza-session':s.token}:{})},body:JSON.stringify(input)}),env);
  const send=(s,confirmation)=>req('/account/deletion-request',s,{confirmation});
  assert.equal((await send(null,a.email)).status,401);assert.equal((await send(sb,a.email)).status,400);
  const r=await send(sa,a.email);assert.equal(r.status,200,await r.clone().text());const one=await r.json();assert.equal(one.status,'pending_review');
  const replay=await (await send(sa,a.email)).json();assert.equal(replay.requestId,one.requestId);
  assert.equal((await db.prepare('SELECT count(*) n FROM contact_messages').first()).n,1);
  assert.equal((await db.prepare('SELECT count(*) n FROM _playza_auth_users WHERE id=?').bind(a.id).first()).n,1);
  assert.equal((await req('/account/admin-management',sb,{action:'messages'})).status,403);
  const inbox=await (await req('/account/admin-management',staff,{action:'messages'})).json();
  assert.equal(inbox.rows[0].id,one.requestId);assert.ok(inbox.rows[0].message.includes(a.id));assert.equal(inbox.rows[0].email,a.email);
 }finally{db.close();}
});
