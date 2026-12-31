import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../cloudflare/auth-preview-worker.mjs';
import {TestD1,TestR2,TEST_KEY,seedAccount,seedGame} from './helpers/runtime-db.mjs';
import {issueSession} from '../cloudflare/runtime/auth.mjs';
import {trainingCatalog} from '../cloudflare/runtime/training-catalog.mjs';
const uid=()=>crypto.randomUUID();
test('academy following and imported training history are private, count is public only',async()=>{
 const db=new TestD1(),env={PLAYZA_DB:db,PLAYZA_FILES:new TestR2(),RUNTIME_SERVICE_KEY:TEST_KEY};
 try{
  const [a,b,admin]=await Promise.all([seedAccount(db),seedAccount(db),seedAccount(db,{email:'mo.dowaik@gmail.com'})]);
  const [aa,bb,adm]=await Promise.all([a,b,admin].map(x=>issueSession(db,{userId:x.id,verifiedHash:x.encrypted_password})));
  const academy=uid(),hidden=uid(),program=uid();
  await db.prepare("INSERT INTO academies(id,name,slug,is_public) VALUES(?,?,?,1)").bind(academy,'Fixture','fixture').run();
  await db.prepare("INSERT INTO academies(id,name,slug,is_public) VALUES(?,?,?,0)").bind(hidden,'Hidden','hidden').run();
  const call=(token,input,path='/account/academy-member')=>worker.fetch(new Request('https://test.invalid'+path,{method:'POST',headers:{'x-playza-service-key':TEST_KEY,...(token?{'x-playza-session':token}:{}),'content-type':'application/json'},body:JSON.stringify(input)}),env);
  const ok=async(r)=>{assert.equal(r.status,200);return r.json()};
  assert.equal((await call(null,{action:'follows'})).status,401);assert.equal((await call(aa.token,{action:'follow',academyId:hidden})).status,404);
  await ok(await call(aa.token,{action:'follow',academyId:academy}));await ok(await call(aa.token,{action:'follow',academyId:academy}));
  const follows=(await ok(await call(aa.token,{action:'follows'}))).rows;assert.equal(follows.length,1);assert.equal(follows[0].academy.name,'Fixture');assert.equal((await ok(await call(bb.token,{action:'follows'}))).rows.length,0);
  assert.equal((await ok(await call(null,{view:'academy-followers',id:academy},'/public/details'))).count,1);assert.equal((await call(null,{view:'academy-followers',id:hidden},'/public/details')).status,404);
  await ok(await call(bb.token,{action:'unfollow',academyId:academy}));assert.equal((await ok(await call(null,{view:'academy-followers',id:academy},'/public/details'))).count,1);
  const id=uid();
  await db.prepare("INSERT INTO academy_training_bookings(id,program_id,member_id,kind,amount,status,details,receipt_path) VALUES(?,?,?,'trial',100,'approved',?,?)").bind(id,program,a.id,JSON.stringify({academy:'Fixture',program:'Class',member:'Fixture player',sessions:[{session_date:'2099-06-01',starts_at:'18:00:00',ends_at:'19:00:00',seats_left:1}]}),'private-receipt').run();
  const h=(await ok(await call(aa.token,{action:'training-history'}))).rows;assert.equal(h.length,1);assert.equal(h[0].details.sessions.length,1);assert.equal(h[0].receipt_path,null);assert.equal(h[0].receipt_available,true);
  assert.equal((await ok(await call(bb.token,{action:'training-history'}))).rows.length,0);assert.equal((await call(bb.token,{action:'training-history',admin:true})).status,403);assert.equal((await ok(await call(adm.token,{action:'training-history',admin:true}))).rows.length,1);
 }finally{db.close()}
});
test('training capacity uses Cairo date, public visibility, shared group courts, overlapping game/rental and blocks',async()=>{
 const db=new TestD1();try{
 const academy=uid(),hidden=uid(),venue=uid(),sport=uid(),program=uid(),other=uid(),player=await seedAccount(db);
 await db.prepare("INSERT INTO academies(id,name,slug,is_public) VALUES(?,?,?,1)").bind(academy,'Fixture','fixture').run();
 await db.prepare("INSERT INTO academies(id,name,slug,is_public) VALUES(?,?,?,0)").bind(hidden,'Hidden','hidden').run();
 await db.prepare("INSERT INTO sports(id,academy_id,name) VALUES(?,?,'Volleyball')").bind(sport,academy).run();
 await db.prepare("INSERT INTO venues(id,academy_id,sport_id,name,approval_status,court_count,working_hours,unavailable_slots,blocked_dates,court_availability) VALUES(?,?,?,'Fixture Court','approved',1,'[]','[]','[]','[]')").bind(venue,academy,sport).run();
 const now=Date.parse('2026-12-31T10:00:00Z'),date='2026-12-31',schedule=JSON.stringify([{weekday:4,start:'18:00',end:'19:00'}]);
 for(const [id,aid] of [[program,academy],[other,hidden]])await db.prepare("INSERT INTO academy_training_programs(id,academy_id,sport_id,venue_id,name,monthly_sessions,monthly_price,trial_price,capacity,schedule,active,gender) VALUES(?,?,?,?,'Fixture Class',4,300,100,2,?,1,'mixed')").bind(id,aid,sport,venue,schedule).run();
 const catalog=()=>trainingCatalog(db,{},now);
 let result=await catalog();assert.equal(result.rows.length,1);assert.equal(result.rows[0].slots[0].session_date,date);assert.equal(result.rows[0].slots[0].seats_left,2);assert.equal(result.rows[0].monthly_price,300);
 const booking=uid();await db.prepare("INSERT INTO academy_training_bookings(id,program_id,member_id,kind,amount,status,hold_until) VALUES(?,?,?,'trial',100,'approved',?)").bind(booking,program,player.id,'2027-01-01').run();
 await db.prepare("INSERT INTO academy_training_booking_sessions(booking_id,program_id,session_date,starts_at,ends_at,court_number) VALUES(?,?,?,?,?,1)").bind(booking,program,date,'18:00:00','19:00:00').run();
 result=await catalog();assert.equal(result.rows[0].slots[0].seats_left,1);
 await seedGame(db,{playground_id:venue,game_date:date,start_time:'18:30:00',duration_hours:1,court_number:1});
 result=await catalog();assert.equal(result.rows[0].slots[0].seats_left,0);
 await db.prepare("UPDATE friendly_games SET status='cancelled' WHERE playground_id=?").bind(venue).run();
 await db.prepare("UPDATE venues SET blocked_dates=? WHERE id=?").bind(JSON.stringify([{date,all_day:true}]),venue).run();
 result=await catalog();assert.equal(result.rows[0].slots[0].seats_left,0);assert.equal(result.rows[0].slots[1].seats_left,2);
 assert.ok(!JSON.stringify(result).includes(booking));assert.ok(!JSON.stringify(result).includes(player.id));
 }finally{db.close()}
});
