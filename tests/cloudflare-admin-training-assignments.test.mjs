import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';
import {TestD1,TestR2,seedAccount,TEST_KEY} from './helpers/runtime-db.mjs';import {issueSession} from '../cloudflare/runtime/auth.mjs';import worker from '../cloudflare/auth-preview-worker.mjs';
const id=()=>crypto.randomUUID();
test('native admin training assignment uses exact price and seat holds; manual collection requires reference and stays immutable',async()=>{
 const db=new TestD1(),env={PLAYZA_DB:db,PLAYZA_FILES:new TestR2(),RUNTIME_SERVICE_KEY:TEST_KEY};try{
 for(const f of ['0012_native_organizer_rent.sql','0014_native_training.sql','0015_native_training_ledger.sql','0016_native_training_media.sql','0017_native_shop.sql','0018_native_owner_rentals.sql','0023_native_academy_finance.sql','0031_native_transaction_emails.sql','0032_native_admin_training_assignments.sql'])db.sqlite.exec(readFileSync(new URL('../cloudflare/migrations/'+f,import.meta.url),'utf8'));
 const a=id(),sport=id(),venue=id(),program=id();await db.prepare("INSERT INTO academies(id,name,slug,is_public) VALUES(?,'QA','qa',1)").bind(a).run();
 await db.prepare("INSERT INTO sports(id,academy_id,name) VALUES(?,?,'Volleyball')").bind(sport,a).run();
 await db.prepare("INSERT INTO venues(id,name,academy_id,sport_id,approval_status,court_count,working_hours,unavailable_slots,blocked_dates,court_availability) VALUES(?,'QA Court',?,?,'approved',1,'[]','[]','[]','[]')").bind(venue,a,sport).run();
 const schedule=JSON.stringify(Array.from({length:7},(_,weekday)=>({weekday,start:'18:00',end:'19:00'})));
 await db.prepare("INSERT INTO academy_training_programs(id,academy_id,sport_id,venue_id,name,active,schedule,capacity,monthly_sessions,monthly_price,trial_price,gender) VALUES(?,?,?,?,'QA',1,?,2,8,800,150,'mixed')").bind(program,a,sport,venue,schedule).run();
 const [admin,one,two,other]=await Promise.all([seedAccount(db,{email:'mo.dowaik@gmail.com'}),seedAccount(db),seedAccount(db),seedAccount(db)]);
 for(const x of [one,two,other])await db.prepare("UPDATE profiles SET role='member',subscription_sessions=5 WHERE id=?").bind(x.id).run();
 const s=await issueSession(db,{userId:admin.id,verifiedHash:admin.encrypted_password}),o=await issueSession(db,{userId:other.id,verifiedHash:other.encrypted_password});
 const req=(session,input)=>worker.fetch(new Request('https://test.invalid/account/platform-records',{method:'POST',headers:{'x-playza-service-key':TEST_KEY,'x-playza-session':session.token,'content-type':'application/json'},body:JSON.stringify(input)}),env);
 const read=async(r,status=200)=>{assert.equal(r.status,status,await r.clone().text());return r.json()};
 const assign={action:'admin-training-assign',memberId:one.id,programId:program,requestId:id(),sessions:1,paid:false,expectedAmountPiastres:15000};
 await read(await req(o,assign),403);await read(await req(s,{...assign,expectedAmountPiastres:1}),409);
 const first=await read(await req(s,assign)),booking=first.bookingId;assert.ok((await read(await req(s,assign))).replayed);
 let b=await db.prepare('SELECT * FROM academy_training_bookings WHERE id=?').bind(booking).first();assert.equal(b.status,'awaiting_payment');assert.equal(b.amount,150);assert.equal(JSON.parse(b.details).admin_assigned,true);
 assert.equal((await db.prepare('SELECT subscription_sessions FROM profiles WHERE id=?').bind(one.id).first()).subscription_sessions,5);
 const confirm={action:'admin-training-confirm',bookingId:booking,confirmed:true,method:'cash',reference:'QA-RECEIPT-1',expectedAmountPiastres:15000};
 await read(await req(s,{...confirm,reference:''}),400);await read(await req(s,{...confirm,expectedAmountPiastres:1}),400);await read(await req(s,confirm));assert.ok((await read(await req(s,confirm))).replayed);
 b=await db.prepare('SELECT * FROM academy_training_bookings WHERE id=?').bind(booking).first();assert.equal(b.status,'approved');assert.equal(b.pay_method,'admin_recorded');
 assert.equal((await db.prepare("SELECT amount FROM academy_member_ledger WHERE booking_id=? AND kind='payment'").bind(booking).first()).amount,150);
 const paid={...assign,requestId:id(),memberId:two.id,sessions:4,paid:true,confirmed:true,method:'instapay',reference:'QA-RECEIPT-1',expectedAmountPiastres:40000};
 await read(await req(s,paid),409);const second=await read(await req(s,{...paid,reference:'QA-RECEIPT-2'}));assert.equal((await db.prepare('SELECT count(*) n FROM academy_training_booking_sessions WHERE booking_id=?').bind(second.bookingId).first()).n,4);
 assert.equal((await db.prepare("SELECT amount FROM academy_member_ledger WHERE booking_id=? AND kind='payment'").bind(second.bookingId).first()).amount,400);
 assert.equal((await db.prepare("SELECT count(*) n FROM playza_native_email_events WHERE id LIKE 'admin-training:%'").first()).n,2);
 await assert.rejects(()=>db.prepare("UPDATE playza_native_admin_training_collections SET reference='bad' WHERE booking_id=?").bind(booking).run(),/COLLECTION_IMMUTABLE/);
 }finally{db.close()}
});
