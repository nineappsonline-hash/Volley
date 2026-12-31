import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {TestD1,TestR2,seedAccount} from './helpers/runtime-db.mjs';
import {nativeCreateGame,nativeCourtQuote} from '../cloudflare/runtime/organizer.mjs';
import {nativePayExistingShare,nativePayRent,nativeReviewPayment} from '../cloudflare/runtime/manual-match-payments.mjs';
import {sha256} from '../cloudflare/runtime/security.mjs';
async function fixture(){
 process.env.PLAYZA_TEST_SCHEMA='current';const db=new TestD1(),r2=new TestR2();
 db.sqlite.exec(readFileSync(new URL('../cloudflare/migrations/0012_native_organizer_rent.sql',import.meta.url),'utf8'));
 const member=await seedAccount(db),admin=await seedAccount(db,{email:'mo.dowaik@gmail.com'});const sessions=[];
 for(const a of [member,admin]){const hash=crypto.randomUUID();await db.prepare("INSERT INTO playza_runtime_sessions(token_hash,user_id,created_at,last_seen_at) VALUES(?,?,?,?)").bind(hash,a.id,new Date().toISOString(),new Date().toISOString()).run();await db.prepare('UPDATE profiles SET is_active=1 WHERE id=?').bind(a.id).run();sessions.push({account:a,hash});}
 const sid=crypto.randomUUID(),vid=crypto.randomUUID();await db.prepare("INSERT INTO sports(id,name) VALUES(?,'Volleyball')").bind(sid).run();
 await db.prepare("INSERT INTO venues(id,sport_id,name,approval_status,rental_cost,court_count,working_hours,unavailable_slots,court_availability,blocked_dates) VALUES(?,?,'Fixture court','approved',400,1,'[]','[]','[]','[]')").bind(vid,sid).run();
 const input={requestId:crypto.randomUUID(),title:'Fixture game',sport:'Volleyball',playgroundId:vid,game_date:'2099-06-01',start_time:'20:00',max_players:12,min_players:10,duration_hours:2,gender:'mixed'};
 const receipt=async key=>{const bytes=new TextEncoder().encode('fixture receipt '+key);await r2.put(key,bytes,{});await db.prepare("INSERT INTO playza_runtime_uploads(object_key,owner_id,content_type,byte_length,created_at) VALUES(?,?,'image/jpeg',?,?)").bind(key,member.id,bytes.length,new Date().toISOString()).run();await db.prepare("INSERT INTO playza_runtime_receipt_hashes(object_key,owner_id,sha256) VALUES(?,?,?)").bind(key,member.id,await sha256(bytes)).run();return key;};
 return {db,r2,member,session:sessions[0],admin:sessions[1],vid,input,receipt};
}
test('authoritative quote, draft publication, court collision and exact share approval',async()=>{
 const {db,r2,session,admin,vid,input,receipt}=await fixture();
 const quote=await nativeCourtQuote(db,{venueId:vid,hours:2});assert.equal(quote.per_player,100);assert.equal(quote.full_court,1000);
 const draft=await nativeCreateGame(db,session,input);assert.equal(draft.amount,100);assert.equal(draft.remaining,900);
 assert.equal((await nativeCreateGame(db,session,input)).id,draft.id);
 await assert.rejects(nativeCreateGame(db,session,{...input,requestId:crypto.randomUUID()}),/COURT_UNAVAILABLE/);
 const game=()=>db.prepare('SELECT * FROM friendly_games WHERE id=?').bind(draft.id).first();
 assert.equal((await game()).creation_payment_approved,0);
 const pid=(await db.prepare('SELECT id FROM friendly_game_participants WHERE game_id=?').bind(draft.id).first()).id,key=await receipt('organizer-fixture-key');
 await assert.rejects(nativePayExistingShare(db,r2,session,{gameId:draft.id,paymentMethod:'instapay',receiptKey:key,expectedAmountPiastres:1}),/PRICE_CHANGED/);
 await nativePayExistingShare(db,r2,session,{gameId:draft.id,paymentMethod:'instapay',receiptKey:key,expectedAmountPiastres:10000});
 assert.equal((await game()).creation_payment_approved,0);
 await nativeReviewPayment(db,r2,admin,{participantId:pid,decision:'approved',confirmedPayment:true,confirmedAmountPiastres:10000,paymentReference:'fixture-organizer-1'});
 assert.equal((await game()).creation_payment_approved,1);db.close();
});
test('rent topup server balance, idempotency, receipt ownership and admin review',async()=>{
 const {db,r2,session,admin,input,receipt}=await fixture(),draft=await nativeCreateGame(db,session,input),key=await receipt('share-fixture');
 await nativePayExistingShare(db,r2,session,{gameId:draft.id,paymentMethod:'instapay',receiptKey:key,expectedAmountPiastres:10000});
 await assert.rejects(nativePayRent(db,r2,session,{gameId:draft.id,paymentMethod:'e_wallet',receiptKey:key,expectedAmountPiastres:90000}),/RENT_PAYMENT_CONFLICT/);
 const rentKey=await receipt('rent-fixture');
 const pay={gameId:draft.id,paymentMethod:'e_wallet',receiptKey:rentKey,expectedAmountPiastres:90000};
 await assert.rejects(nativePayRent(db,r2,session,{...pay,expectedAmountPiastres:89999}),/PRICE_CHANGED/);
 assert.equal((await nativePayRent(db,r2,session,pay)).amount,900);
 assert.equal((await nativePayRent(db,r2,session,pay)).replayed,true);
 const id=(await db.prepare('SELECT id FROM friendly_game_rent_payments WHERE game_id=?').bind(draft.id).first()).id;
 await assert.rejects(nativeReviewPayment(db,r2,session,{participantId:id,decision:'approved',confirmedPayment:true,confirmedAmountPiastres:90000,paymentReference:'fixture-rent'}),/ADMIN_REQUIRED/);
 await nativeReviewPayment(db,r2,admin,{participantId:id,decision:'approved',confirmedPayment:true,confirmedAmountPiastres:90000,paymentReference:'fixture-rent'});
 assert.equal((await db.prepare('SELECT pay_status FROM friendly_game_rent_payments WHERE id=?').bind(id).first()).pay_status,'approved');
 await assert.rejects(db.prepare('DELETE FROM friendly_game_rent_payments WHERE id=?').bind(id).run(),/RENT_PAYMENT_IMMUTABLE/);db.close();
});
test('host full payment matches quote and owner payout liability is staged only after approval',async()=>{
 const {db,r2,session,admin,member,vid,input,receipt}=await fixture();await db.prepare('UPDATE venues SET owner_profile_id=? WHERE id=?').bind(member.id,vid).run();
 const draft=await nativeCreateGame(db,session,{...input,hostPays:true});assert.equal(draft.amount,1000);assert.equal(draft.remaining,0);
 const pid=(await db.prepare('SELECT id FROM friendly_game_participants WHERE game_id=?').bind(draft.id).first()).id,key=await receipt('host-fixture');
 await nativePayExistingShare(db,r2,session,{gameId:draft.id,paymentMethod:'instapay',receiptKey:key,expectedAmountPiastres:100000});
 assert.equal(await db.prepare('SELECT * FROM court_owner_payouts WHERE game_id=?').bind(draft.id).first(),null);
 await nativeReviewPayment(db,r2,admin,{participantId:pid,decision:'approved',confirmedPayment:true,confirmedAmountPiastres:100000,paymentReference:'fixture-host'});
 const payout=await db.prepare('SELECT * FROM court_owner_payouts WHERE game_id=?').bind(draft.id).first();assert.equal(payout.rental_amount,800);assert.equal(payout.paid_at,null);db.close();
});

test('venue blocks, rental occupancy, training sessions and atomic court contention',async()=>{
 const {db,session,vid,input}=await fixture();
 await db.prepare("UPDATE venues SET blocked_dates=? WHERE id=?").bind(JSON.stringify([{date:input.game_date,all_day:true}]),vid).run();
 await assert.rejects(nativeCreateGame(db,session,input),/COURT_UNAVAILABLE/);
 await db.prepare("UPDATE venues SET blocked_dates='[]' WHERE id=?").bind(vid).run();
 await db.prepare("INSERT INTO venue_rentals(id,venue_id,rental_date,start_time,hours,court_number) VALUES(?,?,?,?,?,1)").bind(crypto.randomUUID(),vid,input.game_date,'19:30',1).run();
 await assert.rejects(nativeCreateGame(db,session,input),/COURT_UNAVAILABLE/);
 await db.prepare('DELETE FROM venue_rentals WHERE venue_id=?').bind(vid).run();
 await db.prepare("INSERT INTO training_sessions(id,venue_id,date,time,duration_minutes,court_number,status) VALUES(?,?,?,?,?,1,'scheduled')").bind(crypto.randomUUID(),vid,input.game_date,'21:00',60).run();
 await assert.rejects(nativeCreateGame(db,session,input),/COURT_UNAVAILABLE/);
 await db.prepare('DELETE FROM training_sessions WHERE venue_id=?').bind(vid).run();
 const r=await Promise.allSettled([nativeCreateGame(db,session,input),nativeCreateGame(db,session,{...input,requestId:crypto.randomUUID()})]);
 assert.equal(r.filter(x=>x.status==='fulfilled').length,1);
 assert.equal((await db.prepare('SELECT count(*) as n FROM friendly_games WHERE playground_id=?').bind(vid).first()).n,1);
 db.close();
});
test('wrong or duplicate payment reference cannot publish a game, reject only zero received',async()=>{
 const {db,r2,session,admin,input,receipt}=await fixture();
 const game=await nativeCreateGame(db,session,input),id=(await db.prepare("SELECT id FROM friendly_game_participants WHERE game_id=?").bind(game.id).first()).id;
 const key=await receipt('reject-fixture');await nativePayExistingShare(db,r2,session,{gameId:game.id,paymentMethod:'instapay',receiptKey:key,expectedAmountPiastres:10000});
 await assert.rejects(nativeReviewPayment(db,r2,admin,{participantId:id,decision:'approved',confirmedPayment:true,confirmedAmountPiastres:9900,paymentReference:'wrong'}),/PAYMENT_AMOUNT_MISMATCH/);
 await assert.rejects(nativeReviewPayment(db,r2,admin,{participantId:id,decision:'rejected',reason:'fixture'}),/PAYMENT_CONFIRMATION_REQUIRED/);
 await nativeReviewPayment(db,r2,admin,{participantId:id,decision:'rejected',reason:'fixture no funds',confirmedNoPayment:true});
 assert.equal((await db.prepare('SELECT status FROM friendly_games WHERE id=?').bind(game.id).first()).status,'cancelled');
 assert.equal((await db.prepare('SELECT status FROM playza_manual_match_payments WHERE participant_id=?').bind(id).first()).status,'rejected');db.close();
});
