import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import worker from '../cloudflare/auth-preview-worker.mjs';
import {TestD1,TestR2,TEST_KEY,seedAccount,seedGame} from './helpers/runtime-db.mjs';
import {issueSession} from '../cloudflare/runtime/auth.mjs';
const id=()=>crypto.randomUUID();
test('owner rental scope, idempotence, court clashes and immutable paid entries; payout record only after due',async()=>{
 const db=new TestD1(),env={PLAYZA_DB:db,PLAYZA_FILES:new TestR2(),RUNTIME_SERVICE_KEY:TEST_KEY};
 try{
 for(const file of ['0012_native_organizer_rent.sql','0014_native_training.sql','0015_native_training_ledger.sql','0016_native_training_media.sql','0017_native_shop.sql','0018_native_owner_rentals.sql'])db.sqlite.exec(readFileSync(new URL('../cloudflare/migrations/'+file,import.meta.url),'utf8'));
 const [a,b,admin]=await Promise.all([seedAccount(db),seedAccount(db),seedAccount(db,{email:'mo.dowaik@gmail.com'})]);
 const [aa,bb,adm]=await Promise.all([a,b,admin].map(x=>issueSession(db,{userId:x.id,verifiedHash:x.encrypted_password})));
 const sport=id(),venue=id(),other=id();await db.prepare("INSERT INTO sports(id,name) VALUES(?,'Volleyball')").bind(sport).run();
 for(const [v,own] of [[venue,a.id],[other,b.id]])await db.prepare("INSERT INTO venues(id,sport_id,name,approval_status,owner_profile_id,court_count,working_hours,unavailable_slots,blocked_dates,court_availability) VALUES(?,?,'Fixture Court','approved',?,1,'[]','[]','[]','[]')").bind(v,sport,own).run();
 const req=(token,input,path='/account/owner-rentals')=>worker.fetch(new Request('https://test.invalid'+path,{method:'POST',headers:{'x-playza-service-key':TEST_KEY,'x-playza-session':token,'content-type':'application/json'},body:JSON.stringify(input)}),env);
 const check=async(r,status=200)=>{assert.equal(r.status,status,await r.clone().text());return r.json()};
 const form={action:'save-rental',requestId:id(),venue_id:venue,customer_name:'QA fixture',customer_phone:'00000000000',customer_email:'qa@example.test',price:100,hours:1,rental_date:'2099-01-01',start_time:'18:00:00',is_paid:false,payment_method:null};
 await check(await req(bb.token,form),404);
 const saved=await check(await req(aa.token,form));assert.equal((await check(await req(aa.token,form))).id,saved.id);
 assert.equal((await check(await req(bb.token,{action:'rentals'}))).rows.length,0);
 await check(await req(bb.token,{...form,id:saved.id,venue_id:other,requestId:id()}),404);
 await check(await req(aa.token,{...form,requestId:id()}),409);
 const paid={...form,id:saved.id,requestId:id(),is_paid:true,payment_method:'cash'};await check(await req(aa.token,paid));await check(await req(aa.token,{...paid,requestId:id(),price:1}),409);await check(await req(aa.token,{action:'delete-rental',id:saved.id}),409);
 const unpaid=await check(await req(aa.token,{...form,requestId:id(),start_time:'20:00:00'}));await check(await req(aa.token,{action:'delete-rental',id:unpaid.id}));
 const game=await seedGame(db,{creator_id:b.id,playground_id:venue,game_date:'2000-01-01',start_time:'20:00:00',max_players:18,host_pays:1,host_total:100,booking_total:100,owner_rental_total:80,creation_payment_approved:1});
 await db.prepare('INSERT INTO playza_native_game_creation_requests(user_id,request_id,game_id,input_hash,created_at) VALUES(?,?,?,?,?)').bind(b.id,id(),game.id,'a'.repeat(64),'2000-01-01').run();
 // Native runtime usually creates the organizer paid row through receipt review;
 // this fixture is a controlled already-approved amount with the corresponding
 // liability, not a real transfer.
 await db.prepare("INSERT INTO friendly_game_participants(id,game_id,member_id,role,is_waitlisted,share_amount,pay_status) VALUES(?,?,?,'organizer',0,100,'approved')").bind(id(),game.id,b.id).run();
 const p=await db.prepare("SELECT id FROM court_owner_payouts WHERE game_id=?").bind(game.id).first();assert.ok(p);
 const ledger=await check(await req(aa.token,{action:'payouts'},'/account/owner-payouts'));assert.equal(ledger.rows[0].payable,true);
 assert.equal((await check(await req(bb.token,{action:'payouts'},'/account/owner-payouts'))).rows.length,0);
 const pay={action:'record-payout',id:p.id,paymentReference:'QA manual payout',expectedAmountPiastres:8000,confirmed:true};
 await check(await req(aa.token,pay,'/account/owner-payouts'),403);await check(await req(adm.token,{...pay,expectedAmountPiastres:1},'/account/owner-payouts'),409);
 await check(await req(adm.token,{...pay,confirmed:false},'/account/owner-payouts'),400);await check(await req(adm.token,pay,'/account/owner-payouts'));await check(await req(adm.token,pay,'/account/owner-payouts'));
 assert.ok((await db.prepare('SELECT paid_at FROM court_owner_payouts WHERE id=?').bind(p.id).first()).paid_at);
 }finally{db.close()}
});
