import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import worker from '../cloudflare/auth-preview-worker.mjs';
import {TestD1,TestR2,TEST_KEY,seedAccount} from './helpers/runtime-db.mjs';
import {issueSession} from '../cloudflare/runtime/auth.mjs';
const id=()=>crypto.randomUUID(),png=Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a76sAAAAASUVORK5CYII=','base64'));
class R2 extends TestR2{
 async head(key){const o=this.objects.get(key);return o?{size:o.bytes.length}:null}
 async get(key,options){const o=this.objects.get(key);if(!o)return null;const r=options?.range;return {body:r?o.bytes.slice(r.offset,r.offset+r.length):o.bytes,size:o.bytes.length}}
}
test('academy manager scope, training program create replay, booked terms immutable, private-to-public R2 media',async()=>{
 const db=new TestD1(),bucket=new R2(),env={PLAYZA_DB:db,PLAYZA_FILES:bucket,RUNTIME_SERVICE_KEY:TEST_KEY,PLAYZA_NATIVE_MATCH_ENABLED:'true',PLAYZA_WALLET_PREVIEW_ENABLED:'true'};
 try{
 for(const file of ['0014_native_training.sql','0015_native_training_ledger.sql','0016_native_training_media.sql'])db.sqlite.exec(readFileSync(new URL('../cloudflare/migrations/'+file,import.meta.url),'utf8'));
 const [a,b,c,admin]=await Promise.all([seedAccount(db),seedAccount(db),seedAccount(db),seedAccount(db,{email:'mo.dowaik@gmail.com'})]);
 const academy=id(),other=id(),sport=id(),venue=id(),foreignVenue=id();
 for(const [aid,name] of [[academy,'Own'],[other,'Other']])await db.prepare("INSERT INTO academies(id,name,slug,is_public) VALUES(?,?,?,1)").bind(aid,name,name.toLowerCase()).run();
 await db.prepare("INSERT INTO sports(id,academy_id,name) VALUES(?,?,'Volleyball')").bind(sport,academy).run();
 for(const [aid,v] of [[academy,venue],[other,foreignVenue]])await db.prepare("INSERT INTO venues(id,academy_id,sport_id,name,approval_status,court_count,working_hours,unavailable_slots,blocked_dates,court_availability) VALUES(?,?,?,'Fixture Court','approved',1,'[]','[]','[]','[]')").bind(v,aid,sport).run();
 for(const [u,aid] of [[a,academy],[b,other],[c,academy]])await db.prepare("UPDATE profiles SET role='member',academy_id=?,is_active=1 WHERE id=?").bind(aid,u.id).run();
 await db.prepare("INSERT INTO academy_staff(academy_id,profile_id,role,active) VALUES(?,?,'manager',1)").bind(academy,a.id).run();
 await db.prepare("INSERT INTO academy_staff(academy_id,profile_id,role,active) VALUES(?,?,'manager',1)").bind(other,b.id).run();
 await db.prepare("INSERT INTO academy_staff(academy_id,profile_id,role,active) VALUES(?,?,'receptionist',1)").bind(academy,c.id).run();
 const [aa,bb,cc,adm]=await Promise.all([a,b,c,admin].map(x=>issueSession(db,{userId:x.id,verifiedHash:x.encrypted_password})));
 const req=(token,input,path='/account/academy-member',method='POST')=>worker.fetch(new Request('https://test.invalid'+path,{method,headers:{'x-playza-service-key':TEST_KEY,...(token?{'x-playza-session':token}:{}),'content-type':input instanceof Uint8Array?'image/png':'application/json'},body:input instanceof Uint8Array?input:JSON.stringify(input)}),env);
 const check=async(r,status=200)=>{assert.equal(r.status,status,await r.clone().text());return r.json()};
 const up='/account/training-media?academyId='+academy;
 await check(await req(bb.token,png,up,'PUT'),403);await check(await req(cc.token,png,up,'PUT'),403);
 const media=await check(await req(aa.token,png,up,'PUT'),201);const mid=media.url.slice(-36);
 await check(await req(null,{id:mid},'/public/training-media'),404);
 const preview=await req(aa.token,{id:mid},'/account/training-media');assert.equal(preview.status,200);assert.deepEqual(new Uint8Array(await preview.arrayBuffer()),png);
 const details={academy_id:academy,branch_id:null,name:'Fixture Class',sport:'Volleyball',venue_id:venue,monthly_sessions:4,monthly_price:300,trial_price:100,capacity:3,schedule:[{weekday:4,start:'17:00',end:'18:00'}],min_age:null,max_age:null,gender:'mixed',media:[media]};
 const request={action:'save-training-program',programId:null,requestId:id(),details};
 await check(await req(bb.token,request),403);await check(await req(cc.token,request),403);await check(await req(aa.token,{...request,details:{...details,venue_id:foreignVenue}}),409);
 const p=await check(await req(aa.token,request));assert.equal((await check(await req(aa.token,request))).id,p.id);await check(await req(aa.token,{...request,details:{...details,name:'Different'}}),409);
 const published=await req(null,{id:mid},'/public/training-media');assert.equal(published.status,200);assert.deepEqual(new Uint8Array(await published.arrayBuffer()),png);
 const part=await req(null,{id:mid,range:'bytes=0-7'},'/public/training-media');assert.equal(part.status,206);assert.deepEqual(new Uint8Array(await part.arrayBuffer()),png.slice(0,8));
 const edit={action:'save-training-program',programId:p.id,details:{active:false}};await check(await req(bb.token,edit),403);await check(await req(aa.token,edit));await check(await req(null,{id:mid},'/public/training-media'),404);
 const staff=await check(await req(cc.token,{action:'training-catalog-admin',academyId:academy}));assert.equal(staff.rows.find(x=>x.id===p.id).active,false);
 await check(await req(bb.token,{action:'training-catalog-admin',academyId:academy}),403);
 await db.prepare("INSERT INTO academy_training_bookings(id,program_id,member_id,kind,amount,status) VALUES(?,?,?,'trial',0,'approved')").bind(id(),p.id,c.id).run();
 await check(await req(aa.token,{action:'save-training-program',programId:p.id,details:{...details,monthly_price:1}}),409);
 await check(await req(aa.token,{action:'save-training-program',programId:p.id,details:{...details,name:'Renamed'}}));
 await check(await req(adm.token,{action:'save-training-program',programId:p.id,details:{active:true}}));
 }finally{db.close()}
});
