import test from 'node:test';import assert from 'node:assert/strict';
import {TestD1,TestR2,seedAccount,TEST_KEY} from './helpers/runtime-db.mjs';
import {issueSession} from '../cloudflare/runtime/auth.mjs';import worker from '../cloudflare/auth-preview-worker.mjs';
test('own evaluations and academy owner controls are native and scoped to the correct member and coach',async()=>{
 const db=new TestD1(),env={PLAYZA_DB:db,PLAYZA_FILES:new TestR2(),RUNTIME_SERVICE_KEY:TEST_KEY};try{
  const [a,b,admin,otherAdmin]=await Promise.all([seedAccount(db),seedAccount(db),seedAccount(db),seedAccount(db)]);
  const [sa,sb,staff,otherStaff]=await Promise.all([a,b,admin,otherAdmin].map(x=>issueSession(db,{userId:x.id,verifiedHash:x.encrypted_password})));
  const academy=crypto.randomUUID(),other=crypto.randomUUID(),coach=crypto.randomUUID(),foreignCoach=crypto.randomUUID(),eid=crypto.randomUUID();
  for(const [id,name] of [[academy,'Own academy'],[other,'Other academy']])await db.prepare('INSERT INTO academies(id,name) VALUES (?,?)').bind(id,name).run();
  for(const [id,aid,role] of [[a.id,academy,'member'],[b.id,other,'member'],[admin.id,academy,'admin'],[otherAdmin.id,other,'admin']])await db.prepare('UPDATE profiles SET academy_id=?,role=?,is_active=1 WHERE id=?').bind(aid,role,id).run();
  for(const [id,aid] of [[coach,academy],[foreignCoach,other]])await db.prepare("INSERT INTO coaches(id,academy_id,name) VALUES (?,?,'QA Coach')").bind(id,aid).run();
  const call=(s,input)=>worker.fetch(new Request('https://test.invalid/account/evaluations',{method:'POST',headers:{'x-playza-service-key':TEST_KEY,'content-type':'application/json',...(s?{'x-playza-session':s.token}:{})},body:JSON.stringify(input)}),env);
  const list={action:'list',memberId:a.id};
  assert.equal((await call(null,list)).status,401);assert.equal((await call(sb,list)).status,403);
  assert.deepEqual((await (await call(sa,list)).json()).evaluations,[]);
  const payload={action:'save',id:eid,memberId:a.id,evaluated_by:coach,evaluation_date:'2026-12-31',technique:4,tactics:3,fitness:2,attitude:5,notes:'QA only'};
  assert.equal((await call(sa,payload)).status,403);assert.equal((await call(otherStaff,payload)).status,403);
  assert.equal((await call(staff,{...payload,technique:7})).status,400);assert.equal((await call(staff,{...payload,evaluated_by:foreignCoach})).status,409);
  let r=await call(staff,payload);assert.equal(r.status,200,await r.clone().text());
  const rows=(await (await call(sa,list)).json()).evaluations;assert.equal(rows.length,1);assert.equal(rows[0].coach_name,'QA Coach');assert.equal(rows[0].technique,4);
  assert.equal((await call(staff,{...payload,technique:5})).status,200);assert.equal((await (await call(sa,list)).json()).evaluations[0].technique,5);
  assert.equal((await call(otherStaff,{action:'delete',id:eid})).status,403);assert.equal((await call(staff,{action:'delete',id:eid})).status,200);
  assert.deepEqual((await (await call(sa,list)).json()).evaluations,[]);
 }finally{db.close()}
});
