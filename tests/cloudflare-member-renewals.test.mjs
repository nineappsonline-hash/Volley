import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import worker from '../cloudflare/auth-preview-worker.mjs';
import {TestD1,TestR2,TEST_KEY,seedAccount} from './helpers/runtime-db.mjs';
import {issueSession} from '../cloudflare/runtime/auth.mjs';
const id=()=>crypto.randomUUID();
test('member renewal list, plan snapshot, guardian scope and one pending request',async()=>{
 const db=new TestD1(),env={PLAYZA_DB:db,PLAYZA_FILES:new TestR2(),RUNTIME_SERVICE_KEY:TEST_KEY};
 try{
 db.sqlite.exec(readFileSync(new URL('../cloudflare/migrations/0024_native_member_renewal.sql',import.meta.url),'utf8'));
 const a=id(),other=id(),plan=id(),plan2=id(),foreign=id();await db.prepare("INSERT INTO academies(id,name,slug,is_public) VALUES(?,'QA','qa',1),(?,'Other','other',1)").bind(a,other).run();
 await db.prepare("INSERT INTO membership_plans(id,academy_id,name,sessions_count,price,is_active) VALUES(?,?,'QA Plan',8,400,1),(?,?,'QA Plan 2',4,250,1),(?,?,'Foreign',8,1,1)").bind(plan,a,plan2,a,foreign,other).run();
 const [owner,member,guardian,outsider]=await Promise.all([seedAccount(db),seedAccount(db),seedAccount(db),seedAccount(db)]);
 for(const [x,aid,role] of [[owner,a,'admin'],[member,a,'member'],[guardian,a,'member'],[outsider,other,'member']])await db.prepare('UPDATE profiles SET academy_id=?,role=?,is_active=1 WHERE id=?').bind(aid,role,x.id).run();
 await db.prepare('UPDATE profiles SET guardian_id=? WHERE id=?').bind(guardian.id,member.id).run();
 const [os,ms,gs,xs]=await Promise.all([owner,member,guardian,outsider].map(x=>issueSession(db,{userId:x.id,verifiedHash:x.encrypted_password})));
 const req=(s,input)=>worker.fetch(new Request('https://test.invalid/account/academy-member',{method:'POST',headers:{'x-playza-service-key':TEST_KEY,'x-playza-session':s.token,'content-type':'application/json'},body:JSON.stringify(input)}),env);
 const read=async(r,status=200)=>{assert.equal(r.status,status,await r.clone().text());return r.json()};
 const input={action:'request-renewal',memberId:member.id,planId:plan};
 await read(await req(xs,input),404);await read(await req(os,input),404);
 assert.equal((await read(await req(gs,{action:'renewal-plans',memberId:member.id,academyId:a}))).rows.length,2);
 await read(await req(ms,{...input,planId:foreign}),404);
 const r=await read(await req(gs,input));assert.ok((await read(await req(ms,input))).replayed);await read(await req(ms,{...input,planId:plan2}),409);
 const view=await read(await req(gs,{action:'renewal-list',memberId:member.id}));assert.equal(view.rows[0].id,r.id);assert.equal(view.rows[0].amount,400);
 assert.equal((await read(await req(os,{action:'renewal-list',admin:true}))).rows.length,1);
 await read(await req(ms,{action:'renewal-list',admin:true}),403);
 assert.equal((await db.prepare('SELECT count(*) n FROM payments').first()).n,0);
 }finally{db.close()}
});
