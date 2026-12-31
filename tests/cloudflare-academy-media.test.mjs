import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import worker from '../cloudflare/auth-preview-worker.mjs';
import {TestD1,TestR2,TEST_KEY,seedAccount} from './helpers/runtime-db.mjs';
import {issueSession} from '../cloudflare/runtime/auth.mjs';
const id=()=>crypto.randomUUID();
const png=Uint8Array.from([137,80,78,71,13,10,26,10,0,0,0,0]);
test('academy media private ownership, published bytes, deletion and rejected foreign uploads',async()=>{
 const db=new TestD1(),bucket=new TestR2(),env={PLAYZA_DB:db,PLAYZA_FILES:bucket,RUNTIME_SERVICE_KEY:TEST_KEY};
 try{
 for(const f of ['0002_public_media.sql','0020_native_academy_settings.sql']){try{db.sqlite.exec(readFileSync(new URL('../cloudflare/migrations/'+f,import.meta.url),'utf8'))}catch(e){if(f.startsWith('0020'))throw e}}
 const a=id(),other=id();await db.prepare("INSERT INTO academies(id,name,slug,is_public) VALUES(?,'QA Academy','qa-academy',0),(?,'Other','other',1)").bind(a,other).run();
 const [owner,outsider]=await Promise.all([seedAccount(db),seedAccount(db)]);
 await db.prepare("UPDATE profiles SET academy_id=?,role='admin',is_active=1 WHERE id=?").bind(a,owner.id).run();
 await db.prepare("UPDATE profiles SET academy_id=?,role='admin',is_active=1 WHERE id=?").bind(other,outsider.id).run();
 const os=await issueSession(db,{userId:owner.id,verifiedHash:owner.encrypted_password}),xs=await issueSession(db,{userId:outsider.id,verifiedHash:outsider.encrypted_password});
 const headers=s=>({'x-playza-service-key':TEST_KEY,...(s?{'x-playza-session':s.token}:{})});
 const req=(s,input,path='/account/academy-media')=>worker.fetch(new Request('https://test.invalid'+path,{method:'POST',headers:{...headers(s),'content-type':'application/json'},body:JSON.stringify(input)}),env);
 const upload=(s,slot,rid,bytes=png)=>{const form=new FormData();form.set('academyId',a);form.set('slot',slot);form.set('requestId',rid);form.set('caption','QA fixture');form.set('file',new Blob([bytes],{type:'image/png'}),'qa.png');return worker.fetch(new Request('https://test.invalid/account/academy-media',{method:'PUT',headers:headers(s),body:form}),env)};
 const json=async(r,status=200)=>{assert.equal(r.status,status,await r.clone().text());return r.json()};
 const exact=async r=>{assert.equal(r.status,200,await r.clone().text());assert.deepEqual(new Uint8Array(await r.arrayBuffer()),png)};
 const logo=id(),photo=id();await json(await upload(xs,'logo',logo),403);await json(await upload(os,'logo',id(),new Uint8Array([0,1,2])),415);await json(await upload(os,'logo',logo),201);assert.ok((await json(await upload(os,'logo',logo),201)).replayed);
 await exact(await req(os,{academyId:a,slot:'logo',action:'read'}));await json(await req(xs,{academyId:a,slot:'logo',action:'read'}),403);
 await json(await req(null,{id:a,entity:'academy',slot:'logo'},'/public/media'),404);
 await json(await upload(os,'photo',photo),201);
 await json(await req(os,{action:'save-academy',updates:{is_public:true}},'/account/academy-member'));
 await exact(await req(null,{id:a,entity:'academy',slot:'logo'},'/public/media'));
 await exact(await req(null,{id:photo,entity:'gallery',slot:'photo'},'/public/media'));
 const gallery=await json(await req(null,{academyId:a},'/public/academy-gallery'));assert.equal(gallery.rows.length,1);
 await json(await req(xs,{action:'delete-photo',photoId:photo}),403);await json(await req(os,{action:'delete-photo',photoId:photo}));
 await json(await req(null,{id:photo,entity:'gallery',slot:'photo'},'/public/media'),404);
 }finally{db.close()}
});
