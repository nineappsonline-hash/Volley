import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {TestD1,TestR2,TEST_KEY,seedAccount} from './helpers/runtime-db.mjs';
import {issueSession} from '../cloudflare/runtime/auth.mjs';
import worker from '../cloudflare/auth-preview-worker.mjs';

test('family native HTTP: adult verification, self-service CRUD, no cross-guardian access, idempotent creation, and historical records preserved', async()=>{
 const db=new TestD1();db.sqlite.exec(readFileSync(new URL('../cloudflare/migrations/0036_native_family_audit.sql',import.meta.url),'utf8'));
 const env={PLAYZA_DB:db,PLAYZA_FILES:new TestR2(),RUNTIME_SERVICE_KEY:TEST_KEY};
 try{
  const [parent,other,admin,minor]=await Promise.all([seedAccount(db),seedAccount(db),seedAccount(db,{email:'mo.dowaik@gmail.com'}),seedAccount(db)]);
  const [ps,os,as,ms]=await Promise.all([parent,other,admin,minor].map(x=>issueSession(db,{userId:x.id,verifiedHash:x.encrypted_password})));
  const academy=crypto.randomUUID(),otherAcademy=crypto.randomUUID();
  for(const [id,name] of [[academy,'QA academy'],[otherAcademy,'QA other academy']])await db.prepare('INSERT INTO academies(id,name) VALUES(?,?)').bind(id,name).run();
  for(const [p,aid,date] of [[parent,academy,'1988-05-11'],[other,academy,'1995-06-10'],[minor,academy,'2017-01-01']])await db.prepare("UPDATE profiles SET role='member',academy_id=?,birth_date=?,is_active=1 WHERE id=?").bind(aid,date,p.id).run();
  const call=(session,input,method='POST')=>worker.fetch(new Request('https://test.invalid/account/family',{method,headers:{'x-playza-service-key':TEST_KEY,'content-type':'application/json',...(session?{'x-playza-session':session.token}:{})},...(method==='POST'?{body:JSON.stringify(input)}:{})}),env);
  async function read(session,input,status=200){const r=await call(session,input);const body=await r.json();assert.equal(r.status,status,JSON.stringify(body));return body;}
  await read(null,{action:'list'},401);assert.equal((await call(ps,{},'GET')).status,404);
  assert.deepEqual((await read(ps,{action:'list'})).children,[]);
  assert.equal((await read(ms,{action:'list'})).eligible,false);
  const details={name:'QA child',nickname:'QA nickname',gender:'female',birth_date:'2017-02-20',phone:'01011111111',academy_id:otherAcademy,subscription_sessions:99,email:'fake@example.test'};
  const input={action:'add',requestId:crypto.randomUUID(),details,confirmed:true};
  await read(ms,input,403);await read(ps,{...input,confirmed:false},400);await read(ps,{...input,details:{...details,birth_date:'2017-02-31'}},400);
  const added=await read(ps,input),child=added.id;
  assert.equal((await read(ps,input)).id,child);
  await read(ps,{...input,details:{...details,name:'Different'}},409);
  const p=await db.prepare('SELECT * FROM profiles WHERE id=?').bind(child).first();
  assert.equal(p.email,null);assert.equal(p.guardian_id,parent.id);assert.equal(p.academy_id,academy);assert.equal(p.subscription_sessions,0);assert.equal(p.community_visible,0);assert.equal(p.notify_game_alerts,0);assert.equal(p.checkin_code.length,32);
  assert.equal((await db.prepare('SELECT count(*) n FROM _playza_auth_users WHERE id=?').bind(child).first()).n,0);
  assert.equal((await read(ps,{action:'list'})).children[0].id,child);assert.deepEqual((await read(os,{action:'list'})).children,[]);
  await read(os,{action:'detail',childId:child},404);
  await read(os,{action:'update',childId:child,requestId:crypto.randomUUID(),details:{name:'Attack',gender:'male'}},404);
  await read(os,{action:'remove',childId:child,requestId:crypto.randomUUID(),confirmed:true},409);
  await read(os,{action:'admin-list',parentId:parent.id},403);
  // The academy linked an independent login account: never expose that account's detail.
  await db.prepare('UPDATE profiles SET guardian_id=? WHERE id=?').bind(parent.id,other.id).run();
  assert.equal((await read(ps,{action:'list'})).children.length,1);await read(ps,{action:'detail',childId:other.id},404);
  await db.prepare('UPDATE profiles SET guardian_id=NULL WHERE id=?').bind(other.id).run();
  await read(ps,{action:'update',childId:child,requestId:crypto.randomUUID(),details:{name:'QA updated',gender:'female',birth_date:'2018-03-04',nickname:''}});
  const payment=crypto.randomUUID(),otherPayment=crypto.randomUUID(),session=crypto.randomUUID();
  for(const [id,mid,amount] of [[payment,child,125],[otherPayment,other.id,999]])await db.prepare("INSERT INTO payments(id,member_id,academy_id,amount,payment_date,subscription_sessions,membership_type) VALUES(?,?,?,?,'2026-12-30',8,'full')").bind(id,mid,academy,amount).run();
  await db.prepare("INSERT INTO training_sessions(id,academy_id,date,time,location,status) VALUES(?,?,'2026-12-30','18:00:00','QA venue','completed')").bind(session,academy).run();
  await db.prepare("INSERT INTO attendance(id,member_id,session_id,is_present) VALUES(?,?,?,1)").bind(crypto.randomUUID(),child,session).run();
  await db.prepare("INSERT INTO player_evaluations(id,member_id,academy_id,evaluation_date,technique,tactics,fitness,attitude) VALUES(?,?,?,'2026-12-30',4,3,5,5)").bind(crypto.randomUUID(),child,academy).run();
  await db.prepare("INSERT INTO training_goals(id,member_id,title,progress) VALUES(?,?,'QA goal',50)").bind(crypto.randomUUID(),child).run();
  const d=await read(ps,{action:'detail',childId:child});
  assert.equal(d.child.name,'QA updated');assert.equal(d.child.nickname,null);assert.equal(d.child.total_paid,125);assert.equal(d.child.used_sessions,1);assert.equal(d.payments.length,1);assert.equal(d.payments[0].id,payment);assert.equal(d.attendance.length,1);assert.equal(d.evaluations.length,1);assert.equal(d.goals.length,1);assert.equal(d.canRenew,true);
  // Consent withdrawal hides the historical record from the guardian, without deleting it.
  await db.prepare("INSERT INTO academy_member_details(member_id,academy_id,consent_status) VALUES(?,?,'withdrawn')").bind(child,academy).run();
  await read(ps,{action:'detail',childId:child},404);assert.deepEqual((await read(ps,{action:'list'})).children,[]);
  await db.prepare("UPDATE academy_member_details SET consent_status='granted' WHERE member_id=?").bind(child).run();
  assert.equal((await read(as,{action:'admin-list',parentId:parent.id})).children.length,1);
  await read(as,{action:'admin-set-parent',parentId:parent.id,enabled:false},409);
  await read(as,{action:'admin-save',parentId:parent.id,childId:child,requestId:crypto.randomUUID(),details:{name:'QA updated',gender:'female',birth_date:'2018-03-04',academy_id:otherAcademy}},409);
  await read(as,{action:'admin-save',parentId:other.id,childId:child,requestId:crypto.randomUUID(),details:{name:'Attack',gender:'female',birth_date:'2018-03-04',academy_id:academy}},404);
  await read(ps,{action:'remove',childId:child,requestId:crypto.randomUUID(),confirmed:false},400);
  const unlink={action:'remove',childId:child,requestId:crypto.randomUUID(),confirmed:true};
  await read(ps,unlink);assert.equal((await read(ps,unlink)).replayed,true);assert.deepEqual((await read(ps,{action:'list'})).children,[]);
  assert.equal((await db.prepare('SELECT guardian_id FROM profiles WHERE id=?').bind(child).first()).guardian_id,null);
  assert.equal((await db.prepare('SELECT amount FROM payments WHERE id=?').bind(payment).first()).amount,125);
  await read(ps,{action:'detail',childId:child},404);
  await read(as,{action:'admin-set-parent',parentId:parent.id,enabled:false});
  // Admin may add a new child to verified parent even before they join an academy.
  const create={action:'admin-save',parentId:parent.id,requestId:crypto.randomUUID(),details:{name:'QA admin child',gender:'male',birth_date:'2019-03-05',academy_id:''},confirmed:true};
  const childAdmin=await read(as,create);assert.equal((await read(as,create)).id,childAdmin.id);
  const a=await db.prepare('SELECT academy_id,is_active,email FROM profiles WHERE id=?').bind(childAdmin.id).first();assert.equal(a.academy_id,null);assert.equal(a.is_active,0);assert.equal(a.email,null);
 }finally{db.close()}
});
