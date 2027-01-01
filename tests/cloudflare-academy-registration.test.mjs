import test from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import {readFileSync} from 'node:fs';
import worker from '../cloudflare/auth-preview-worker.mjs';
import {TestD1,TestR2,TEST_KEY,seedAccount} from './helpers/runtime-db.mjs';
import {issueSession} from '../cloudflare/runtime/auth.mjs';

const id=()=>crypto.randomUUID(),passwordHash=bcrypt.hashSync('SyntheticAcademy123!',10);
const png=Uint8Array.from([137,80,78,71,13,10,26,10,1,2]);
const actor=(name,email=name+'@example.test')=>({name,email,username:name,phone:'01000000000',passwordHash,gender:'male',birth_date:'2000-01-01',country:'Egypt',ipHash:id().replaceAll('-','').repeat(2)});
function harness(){
 const db=new TestD1(),bucket=new TestR2(),env={PLAYZA_DB:db,PLAYZA_FILES:bucket,RUNTIME_SERVICE_KEY:TEST_KEY};
 for(const path of ['0020_native_academy_settings.sql','0025_native_venue_management.sql'])db.sqlite.exec(readFileSync(new URL('../cloudflare/migrations/'+path,import.meta.url),'utf8'));
 const call=(path,body,token,method='POST',headers={})=>worker.fetch(new Request('https://qa.invalid'+path,{method,headers:{'content-type':'application/json','x-playza-service-key':TEST_KEY,...(token?{'x-playza-session':token}:{}),...headers},...(['GET','HEAD'].includes(method)?{}:{body:body instanceof Uint8Array?body:JSON.stringify(body)})}),env);
 const result=async(r,status=200)=>{assert.equal(r.status,status,await r.clone().text());return r.json()};
 const signup=(input)=>call('/internal/auth/register',input);
 const admin=(token,input)=>call('/account/admin-management',input,token);
 const member=(token,input)=>call('/account/academy-member',input,token);
 const seedSession=async (email=undefined)=>{const a=await seedAccount(db,email?{email}:{});return (await issueSession(db,{userId:a.id,verifiedHash:a.encrypted_password})).token};
 const count=async table=>(await db.prepare('SELECT COUNT(*) n FROM '+table).first()).n;
 return {db,bucket,call,result,signup,admin,member,seedSession,count};
}
const academy=(venues=[])=>({name:'QA Sports Academy',country:'Egypt',governorate:'Cairo',area:'New Cairo',sports:['Volleyball','Basketball'],venues});

test('new academy registration creates private owner and pending courts atomically, publication requires explicit platform review',async()=>{
 const h=harness();try{
 const {db,result,call,signup,admin,member,seedSession,count}=h;
 const sport=id(),pool=id(),foreign=id();await db.prepare("INSERT INTO sports(id,name) VALUES(?,'Volleyball')").bind(sport).run();
 await db.prepare("INSERT INTO venues(id,name,approval_status,sport_id,photos,working_hours,unavailable_slots,blocked_dates,court_availability,court_count) VALUES(?,'Shared pool','approved',?,'[]','[]','[]','[]','[]',1)").bind(pool,sport).run();
 await db.prepare("INSERT INTO venues(id,name,approval_status,owner_profile_id,sport_id,photos,working_hours,unavailable_slots,blocked_dates,court_availability,court_count) VALUES(?,'Not a pool','approved',?,?,'[]','[]','[]','[]','[]',1)").bind(foreign,id(),sport).run();
 const outsider=await seedSession(),superadmin=await seedSession('mo.dowaik@gmail.com');
 const d='d'.repeat(64),photo=await result(await call('/public/venue-draft-photo',png,null,'PUT',{'x-playza-draft-hash':d,'x-playza-upload-ip':'b'.repeat(64)}),201);
 const court={name:'New court',sport:'Volleyball',address:'QA address',country:'Egypt',governorate:'Cairo',area:'New Cairo',contact_phone:'01000000000',location_link:'https://maps.google.com/maps?q=QA',rental_cost:200,rental_hours:1,court_count:1,photos:['https://playza-native-qa-web.zaitandfilter.workers.dev/api/court-signup/photos?id='+photo.id],court_availability:[{court_number:1,weekday:0,start:'18:00',end:'22:00'}]};
 await result(await signup({...actor('wrong_draft'),academyMode:true,academy:academy([court]),draftHash:'f'.repeat(64)}),400);
 await result(await signup({...actor('steal_court'),academyMode:true,academy:academy([{id:foreign}])}),409);
 assert.equal(await count('academies'),0);
 const data=await result(await signup({...actor('academy_owner'),academyMode:true,academy:academy([{id:pool},court]),draftHash:d,role:'super_admin',email_confirmed_at:'2026-01-01'}));
 assert.equal(data.profile.role,'admin');assert.equal(data.user.email_confirmed_at,null);
 const a=data.profile.academy_id;assert.equal(await count('academies'),1);assert.equal(await count('membership_plans'),2);
 const privateAcademy=(await result(await call('/account/academy',null,data.token,'GET'))).academy;
 assert.equal(privateAcademy.is_public,false);assert.ok(privateAcademy.invite_code);assert.equal(privateAcademy.plan,'elite');
 assert.equal((await result(await call('/catalog/academies',null,null,'GET'))).rows.length,0);
 assert.equal((await result(await member(data.token,{action:'academy-setup-status',academyId:a}))).registration.status,'pending');
 await result(await member(data.token,{action:'save-academy',academyId:a,updates:{is_public:true}}),403);
 await result(await member(outsider,{action:'academy-setup-status',academyId:a}),403);
 await result(await signup({...actor('early_member'),academyCode:privateAcademy.invite_code}),400);
 await result(await admin(outsider,{action:'review-academy-registration',academyId:a,approve:true}),403);
 assert.equal(await count('academy_venues'),0);
 const review=(await result(await admin(superadmin,{action:'academy-registrations'}))).rows[0];assert.equal(review.requested_courts[0].id,pool);
 const v=(await db.prepare("SELECT id,approval_status FROM venues WHERE academy_id=?").bind(a).first());assert.equal(v.approval_status,'pending');
 assert.equal((await call('/public/media',{entity:'venue',id:v.id,slot:'photo',index:0})).status,404);
 const raw=await call('/account/venue-manager',{action:'photo',venueId:v.id,slot:'photo',index:0},data.token);assert.equal(raw.status,200);assert.deepEqual(new Uint8Array(await raw.arrayBuffer()),png);
 await result(await admin(superadmin,{action:'review-academy-registration',academyId:a,approve:true}));
 assert.equal((await result(await call('/catalog/academies',null,null,'GET'))).rows.length,1);
 assert.equal((await db.prepare('SELECT academy_id,owner_profile_id FROM venues WHERE id=?').bind(pool).first()).academy_id,null);
 assert.equal((await db.prepare('SELECT venue_id FROM academy_venues WHERE academy_id=?').bind(a).first()).venue_id,pool);
 assert.equal(await count('playza_native_academy_registrations'),1);
 assert.equal((await result(await admin(superadmin,{action:'review-academy-registration',academyId:a,approve:true}))).replayed,true);
 const invited=await result(await signup({...actor('invited_mem'),academyCode:privateAcademy.invite_code}));
 assert.equal(invited.profile.role,'member');assert.equal(invited.profile.academy_id,a);assert.equal(invited.profile.is_active,false);
 assert.equal(invited.profile.subscription_sessions,null);
 const pending=(await result(await member(data.token,{action:'pending-academy-members',academyId:a}))).rows;assert.equal(pending[0].member_id,invited.user.id);
 await result(await member(outsider,{action:'approve-academy-member',academyId:a,memberId:invited.user.id}),403);
 await result(await member(data.token,{action:'approve-academy-member',academyId:a,memberId:invited.user.id}));
 const memberProfile=(await result(await call('/session',null,invited.token,'GET'))).profile;assert.equal(memberProfile.is_active,true);assert.equal(memberProfile.subscription_sessions,null);
 assert.equal((await result(await member(data.token,{action:'approve-academy-member',academyId:a,memberId:invited.user.id}))).replayed,true);
 const online=await result(await signup(actor('public_joiner')));assert.equal((await result(await member(online.token,{action:'join-public-academy',academyId:a}))).joined,true);
 assert.equal((await result(await member(online.token,{action:'join-public-academy',academyId:a}))).joined,false);
 const history=await result(await signup(actor('old_credits')));await db.prepare('UPDATE profiles SET subscription_sessions=8 WHERE id=?').bind(history.user.id).run();await result(await member(history.token,{action:'join-public-academy',academyId:a}),409);
 await result(await signup({...actor('academy_owner'),academyMode:true,academy:academy()}),409);assert.equal(await count('academies'),1);
 }finally{h.db.close()}
});

test('onboarding prices, coaches, schedule are scoped atomic and replay-safe; reject never publishes',async()=>{
 const h=harness();try{
 const a=await h.result(await h.signup({...actor('another_owner'),academyMode:true,academy:academy()}));
 const outsider=await h.seedSession(),platform=await h.seedSession('mo.dowaik@gmail.com');
 const setup={action:'complete-academy-setup',academyId:a.profile.academy_id,requestId:id(),prices:{monthly_sessions:8,monthly_price:300,tryout_price:50},coaches:[{name:'Coach QA',phone:'01000000000',specialty:'Volleyball'}],slots:[{name:'Sunday',weekday:0,time:'18:00'}]};
 await h.result(await h.member(outsider,setup),403);
 await h.result(await h.member(a.token,{...setup,slots:[{name:'Sunday',weekday:0,time:'25:00'}]}),400);assert.equal(await h.count('coaches'),0);
 await h.result(await h.member(a.token,setup));const replay=await h.result(await h.member(a.token,setup));assert.equal(replay.replayed,true);
 await h.result(await h.member(a.token,{...setup,prices:{...setup.prices,monthly_price:301}}),409);assert.equal(await h.count('coaches'),1);assert.equal(await h.count('schedule_templates'),1);
 await h.result(await h.admin(platform,{action:'review-academy-registration',academyId:setup.academyId,approve:false,note:'QA correction needed'}));
 await h.result(await h.member(a.token,{action:'save-academy',academyId:setup.academyId,updates:{is_public:true}}),403);
 assert.equal((await h.result(await h.call('/catalog/academies',null,null,'GET'))).rows.length,0);
 }finally{h.db.close()}
});

test('explicit platform academy creation is replay-safe, no external communication, existing account unchanged',async()=>{
 const h=harness();try{
 const p=await h.seedSession('mo.dowaik@gmail.com'),outside=await h.seedSession(),body={...academy(),action:'create-academy',requestId:id(),founder:actor('platform_founder'),plan:'plus',is_trial:true,is_public:false,monthly_sessions:4,monthly_price:250,tryout_price:20,membership_plans:[{name:'QA plan',sessions_count:4,price:250}]};
 await h.result(await h.admin(outside,body),403);
 const r=await h.result(await h.admin(p,body));assert.equal((await h.result(await h.admin(p,body))).id,r.id);assert.equal(await h.count('academies'),1);
 await h.result(await h.admin(p,{...body,requestId:id()}),409);assert.equal(await h.count('academies'),1);
 const row=await h.db.prepare('SELECT plan,is_public,monthly_price FROM academies WHERE id=?').bind(r.id).first();assert.equal(row.plan,'plus');assert.equal(row.monthly_price,250);assert.equal(row.is_public,0);
 assert.equal((await h.db.prepare("SELECT count(*) n FROM playza_runtime_sessions WHERE user_id=(SELECT id FROM profiles WHERE academy_id=?)").bind(r.id).first()).n,0);
 }finally{h.db.close()}
});
