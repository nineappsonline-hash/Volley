import test from 'node:test';import assert from 'node:assert/strict';
import {TestD1,TestR2,seedAccount,TEST_KEY} from './helpers/runtime-db.mjs';import {issueSession} from '../cloudflare/runtime/auth.mjs';import worker from '../cloudflare/auth-preview-worker.mjs';
const id=()=>crypto.randomUUID();
test('native platform plan controls and contact inbox are admin-only, rate limited and audited',async()=>{
 const db=new TestD1(),env={PLAYZA_DB:db,PLAYZA_FILES:new TestR2(),RUNTIME_SERVICE_KEY:TEST_KEY};try{
 const [admin,ordinary]=await Promise.all([seedAccount(db,{email:'mo.dowaik@gmail.com'}),seedAccount(db)]);
 const [a,b]=await Promise.all([admin,ordinary].map(x=>issueSession(db,{userId:x.id,verifiedHash:x.encrypted_password})));
 const req=(path,s,input)=>worker.fetch(new Request('https://test.invalid'+path,{method:'POST',headers:{'x-playza-service-key':TEST_KEY,'content-type':'application/json',...(s?{'x-playza-session':s.token}:{})},body:JSON.stringify(input)}),env);
 const read=async(r,status=200)=>{assert.equal(r.status,status,await r.clone().text());return r.json()};
 const work=(s,input)=>req('/account/admin-management',s,input);
 const acc=id();await db.prepare("INSERT INTO academies(id,name,slug,is_public,is_trial,plan,invite_code,calendar_token) VALUES(?,'QA','qa',1,1,'starter','secret','secret')").bind(acc).run();
 await read(await work(b,{action:'academies'}),403);
 const ac=(await read(await work(a,{action:'academies'}))).rows[0];assert.equal(ac.invite_code,'');assert.equal(ac.calendar_token,null);
 await read(await work(a,{action:'set-plan',academyId:acc,plan:'elite'}));await read(await work(a,{action:'extend-trial',academyId:acc,days:7}));await read(await work(a,{action:'convert-paid',academyId:acc}));
 assert.equal((await db.prepare('SELECT plan FROM academies WHERE id=?').bind(acc).first()).plan,'elite');assert.equal((await db.prepare('SELECT count(*) n FROM academy_audit_log WHERE academy_id=?').bind(acc).first()).n,3);
 const contact={name:'QA',phone:'0100',email:'qa@example.test',message:'Synthetic message',ipHash:'a'.repeat(64)};
 const rows=[];for(let i=0;i<4;i++)rows.push(await read(await req('/public/contact',null,contact)));
 await read(await req('/public/contact',null,contact),429);
 await read(await work(b,{action:'messages'}),403);
 assert.equal((await read(await work(a,{action:'unread-messages'}))).count,4);
 await read(await work(a,{action:'mark-messages',ids:[rows[0].id]}));assert.equal((await read(await work(a,{action:'unread-messages'}))).count,3);
 await read(await work(a,{action:'mark-messages'}));assert.equal((await read(await work(a,{action:'unread-messages'}))).count,0);
 }finally{db.close()}
});
