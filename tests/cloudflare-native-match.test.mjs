import {test} from 'node:test';
import assert from 'node:assert/strict';
import {TestD1,TestR2,TEST_KEY,seedAccount,seedGame} from './helpers/runtime-db.mjs';
import {issueSession} from '../cloudflare/runtime/auth.mjs';
import {sha256} from '../cloudflare/runtime/security.mjs';
import {uploadReceipt} from '../cloudflare/runtime/uploads.mjs';
import {nativeMatchBook,nativePayExistingShare,nativeReviewPayment,nativeReviewList,nativeMemberLeave,nativeAdminRemove,nativeCancelGame,nativeAdminAdd} from '../cloudflare/runtime/manual-match-payments.mjs';
import {resolveRefund,walletAccount} from '../cloudflare/runtime/wallet.mjs';
import worker from '../cloudflare/auth-preview-worker.mjs';
const receiptBytes=marker=>new Uint8Array([255,216,255,231,marker,0,255,217]);
async function sess(db,account){const token=(await issueSession(db,{userId:account.id,verifiedHash:account.encrypted_password})).token;return {account,hash:await sha256(token),token};}
async function setup(){const db=new TestD1(),bucket=new TestR2();const admin=await sess(db,await seedAccount(db,{email:'mo.dowaik@gmail.com'})),player=await sess(db,await seedAccount(db)),other=await sess(db,await seedAccount(db));return {db,bucket,admin,player,other};}
const row=(db,id)=>db.prepare('SELECT * FROM friendly_game_participants WHERE id=?').bind(id).first();
async function image(db,bucket,session,marker=1){return (await uploadReceipt(db,bucket,session.account,new Request('https://qa.test',{method:'PUT',body:receiptBytes(marker)}))).key;}
const input=(g,key,more={})=>({gameId:g.id,requestId:crypto.randomUUID(),paymentMethod:'instapay',receiptKey:key,expectedAmountPiastres:10000,...more});
const approve=(id,ref='qa-bank-'+id,more={})=>({participantId:id,decision:'approved',confirmedPayment:true,confirmedAmountPiastres:10000,paymentReference:ref,...more});
test('native private R2 upload and group approval; direct delete/zero/cancel blocked; refund only to real payer',async()=>{
 const {db,bucket,admin,player,other}=await setup();try{
 const game=await seedGame(db,{host_pays:0,share_price:100,max_players:2});const key=await image(db,bucket,player);
 const req=input(game,key,{guests:[{name:'QA guest'}],expectedAmountPiastres:20000});
 await assert.rejects(nativeMatchBook(db,bucket,other,req),{code:'OWN_RECEIPT_REQUIRED'});
 await assert.rejects(nativeMatchBook(db,bucket,player,{...req,expectedAmountPiastres:10000}),{code:'PRICE_CHANGED'});
 const booked=await nativeMatchBook(db,bucket,player,req);assert.equal(booked.paymentStatus,'pending');
 assert.equal((await nativeMatchBook(db,bucket,player,req)).replayed,true);
 assert.equal((await row(db,booked.participantId)).pay_status,'pending');
 const paylist=await nativeReviewList(db,bucket,admin);assert.equal(paylist.payments[0].amountPiastres,20000);assert.equal(paylist.history.filter(x=>x.id===booked.participantId).length,1);assert.equal(paylist.history.find(x=>x.id===booked.participantId).amount_piastres,20000);await assert.rejects(nativeReviewList(db,bucket,other),{code:'ADMIN_REQUIRED'});
 await assert.rejects(nativeAdminRemove(db,admin,{participantId:booked.participantId}),{code:'PAYMENT_REVIEW_REQUIRED'});
 await assert.rejects(nativeCancelGame(db,admin,{gameId:game.id}),{code:'GAME_HAS_UNRESOLVED_PAYMENTS'});
 await assert.rejects(db.prepare("UPDATE friendly_game_participants SET share_amount=0,pay_method=NULL,pay_receipt_url=NULL WHERE id=?").bind(booked.participantId).run(),/PAID_BOOKING_IMMUTABLE/);
 await assert.rejects(db.prepare('DELETE FROM friendly_game_participants WHERE id=?').bind(booked.participantId).run(),/PAYMENT_REVIEW_OR_REFUND_REQUIRED/);
 const cancelled=await nativeMemberLeave(db,player,{gameId:game.id});assert.equal(cancelled.requested,true);assert.ok(await row(db,booked.participantId));
 await assert.rejects(nativeReviewPayment(db,bucket,other,approve(booked.participantId)),{code:'ADMIN_REQUIRED'});
 await assert.rejects(nativeReviewPayment(db,bucket,admin,approve(booked.participantId)),{code:'PAYMENT_AMOUNT_MISMATCH'});
 const verified=approve(booked.participantId,'qa-verified-original',{confirmedAmountPiastres:20000});
 assert.equal((await nativeReviewPayment(db,bucket,admin,verified)).status,'approved');assert.equal((await nativeReviewPayment(db,bucket,admin,verified)).replayed,true);
 assert.equal((await db.prepare("SELECT count(*) n FROM friendly_game_participants WHERE game_id=? AND pay_status='approved'").bind(game.id).first()).n,2);
 await assert.rejects(nativeAdminRemove(db,admin,{participantId:booked.participantId}),{code:'REFUND_REQUIRED'});
 const refund={participantId:booked.participantId,resolution:'wallet',confirmedPayment:true,confirmedAmountPiastres:20000,originalPaymentReference:'unverified-different',reason:'QA'};
 await assert.rejects(resolveRefund(db,admin,refund),{code:'PAYMENT_REFERENCE_MISMATCH'});
 await resolveRefund(db,admin,{...refund,originalPaymentReference:verified.paymentReference});assert.equal((await walletAccount(db,player)).balancePiastres,20000);
 assert.equal(await row(db,booked.participantId),null);
 assert.equal((await nativeCancelGame(db,admin,{gameId:game.id})).ok,true);
 }finally{db.close();}
});
test('duplicate bytes/receipt keys and pending live card checkout cannot create additional manual booking',async()=>{
 const {db,bucket,admin,player,other}=await setup();try{
 const g1=await seedGame(db,{host_pays:0,share_price:100}),g2=await seedGame(db,{host_pays:0,share_price:100}),g3=await seedGame(db,{host_pays:0,share_price:100});
 const one=await image(db,bucket,player,10),same=await image(db,bucket,other,10);
 await nativeMatchBook(db,bucket,player,input(g1,one));
 await assert.rejects(nativeMatchBook(db,bucket,player,input(g2,one)),{code:'BOOKING_CONFLICT_OR_RECEIPT_USED'});
 await assert.rejects(nativeMatchBook(db,bucket,other,input(g2,same)),{code:'BOOKING_CONFLICT_OR_RECEIPT_USED'});
 await db.prepare("INSERT INTO kashier_orders(id,user_id,kind,target_id,details,amount,currency,mode,status) VALUES(?,?,'share',?, ?,100,'EGP','live','pending')").bind(crypto.randomUUID(),player.account.id,crypto.randomUUID(),JSON.stringify({game_id:g3.id})).run();
 await assert.rejects(nativeMatchBook(db,bucket,player,input(g3,await image(db,bucket,player,11))),{code:'CARD_PAYMENT_RECONCILIATION_REQUIRED'});
 }finally{db.close();}
});
test('verified no-payment rejection preserves immutable receipt audit and removes entire group',async()=>{
 const{db,bucket,admin,player}=await setup();try{
 const game=await seedGame(db,{host_pays:0,share_price:100,max_players:2}),key=await image(db,bucket,player,12);
 const booked=await nativeMatchBook(db,bucket,player,input(game,key,{guests:[{name:'QA guest'}],expectedAmountPiastres:20000}));
 const decision={participantId:booked.participantId,decision:'rejected',reason:'No funds were received'};
 await assert.rejects(nativeReviewPayment(db,bucket,admin,decision),{code:'PAYMENT_CONFIRMATION_REQUIRED'});
 const rejected=await nativeReviewPayment(db,bucket,admin,{...decision,confirmedNoPayment:true});assert.equal(rejected.status,'rejected');
 assert.equal((await db.prepare('SELECT count(*) n FROM friendly_game_participants WHERE game_id=?').bind(game.id).first()).n,0);
 const audit=await db.prepare('SELECT status,receipt_key,amount_piastres FROM playza_manual_match_payments WHERE participant_id=?').bind(booked.participantId).first();
 assert.equal(audit.receipt_key,key);assert.equal(audit.amount_piastres,20000);assert.equal(audit.status,'rejected');const list=await nativeReviewList(db,bucket,admin);assert.equal(list.payments.length,0);assert.equal(list.history.find(x=>x.id===booked.participantId).status,'rejected');
 assert.equal((await walletAccount(db,player)).balancePiastres,0);
 }finally{db.close();}
});
test('native existing unpaid player can submit exact receipt; free/complimentary removal safe; rent obligations block cancel',async()=>{
 const{db,bucket,admin,player}=await setup();try{
 const game=await seedGame(db,{host_pays:0,share_price:100,max_players:3}),pid=crypto.randomUUID();
 await db.prepare("INSERT INTO friendly_game_participants(id,game_id,member_id,role,is_waitlisted,share_amount,pay_status) VALUES(?,?,?,'player',0,100,'unpaid')").bind(pid,game.id,player.account.id).run();
 const req={gameId:game.id,paymentMethod:'e_wallet',receiptKey:await image(db,bucket,player,13),expectedAmountPiastres:10000};
 assert.equal((await nativePayExistingShare(db,bucket,player,req)).paymentStatus,'pending');
 assert.equal((await nativePayExistingShare(db,bucket,player,req)).replayed,true);
 assert.equal((await row(db,pid)).pay_status,'pending');
 const free=await seedGame(db,{host_pays:1,max_players:2});
 const c=await nativeAdminAdd(db,admin,{gameId:free.id,name:'Complimentary guest'});
 assert.equal((await nativeAdminRemove(db,admin,{participantId:c.participantId})).removed,true);
 await db.prepare("INSERT INTO friendly_game_rent_payments(id,game_id,member_id,amount,pay_status,pay_method,pay_receipt_url) VALUES(?,?,?,100,'approved','instapay','rent-proof')").bind(crypto.randomUUID(),free.id,player.account.id).run();
 await assert.rejects(nativeCancelGame(db,admin,{gameId:free.id}),{code:'GAME_HAS_UNRESOLVED_PAYMENTS'});
 }finally{db.close();}
});
test('worker gated native endpoints, private receipt ownership, no card bypass and approved wallet booking',async()=>{
 const{db,bucket,admin,player,other}=await setup();try{
 const env={PLAYZA_DB:db,PLAYZA_FILES:bucket,RUNTIME_SERVICE_KEY:TEST_KEY,PLAYZA_NATIVE_MATCH_ENABLED:'false',PLAYZA_WALLET_PREVIEW_ENABLED:'true'};
 const request=(path,session,method='GET',body,key=TEST_KEY)=>worker.fetch(new Request('https://qa.test/account/'+path,{method,headers:{'x-playza-service-key':key,...(session?{'x-playza-session':session.token}:{}),...(body?{'content-type':body instanceof Uint8Array?'image/jpeg':'application/json'}:{})},...(body?{body:body instanceof Uint8Array?body:JSON.stringify(body)}:{})}),env);
 assert.equal((await request('match-admin',admin)).status,404);env.PLAYZA_NATIVE_MATCH_ENABLED='true';
 assert.equal((await request('match-admin',player)).status,403);
 assert.equal((await request('match-receipt',null,'PUT',receiptBytes(21))).status,401);
 const uploaded=await request('match-receipt',player,'PUT',receiptBytes(21));assert.equal(uploaded.status,201);const key=(await uploaded.json()).key;
 assert.equal((await request('match-receipt?key='+encodeURIComponent(key),other)).status,404);
 assert.equal((await request('match-receipt?key='+encodeURIComponent(key),admin)).status,200);
 const g=await seedGame(db,{host_pays:0,share_price:100,max_players:2});const booked=await request('match-book',player,'POST',input(g,key));assert.equal(booked.status,200);const pid=(await booked.json()).participantId;
 assert.equal((await request('match-review',admin,'POST',approve(pid))).status,200);
 assert.equal((await request('checkout',player,'POST',{})).status,501);
 assert.equal((await request('match-leave',player,'POST',{gameId:g.id})).status,200);
 assert.equal((await request('wallet-refund',admin,'POST',{participantId:pid,resolution:'wallet',confirmedPayment:true,confirmedAmountPiastres:10000,originalPaymentReference:'qa-bank-'+pid,reason:'QA'})).status,200);
 const g2=await seedGame(db,{host_pays:0,share_price:100});assert.equal((await request('match-book',player,'POST',{gameId:g2.id,requestId:crypto.randomUUID(),paymentMethod:'wallet',expectedAmountPiastres:10000})).status,200);
 assert.equal((await walletAccount(db,player)).balancePiastres,0);
 }finally{db.close();}
});

test('native approvals list migrated history without changing any payment state',async()=>{
 const {db,bucket,admin,player,other}=await setup();try{
 const game=await seedGame(db,{host_pays:0,share_price:100}),pid=crypto.randomUUID(),guest=crypto.randomUUID(),rent=crypto.randomUUID();
 await db.prepare("INSERT INTO friendly_game_participants(id,game_id,member_id,role,is_waitlisted,share_amount,pay_status,pay_method) VALUES(?,?,?,'player',0,100,'approved','instapay')").bind(pid,game.id,player.account.id).run();
 await db.prepare("INSERT INTO friendly_game_participants(id,game_id,player_name,sponsor_participant_id,role,is_waitlisted,share_amount,pay_status,pay_method) VALUES(?,?,?,?,'player',0,100,'approved','instapay')").bind(guest,game.id,'QA guest',pid).run();
 await db.prepare("INSERT INTO friendly_game_rent_payments(id,game_id,member_id,amount,pay_status,pay_method) VALUES(?,?,?,300,'approved','instapay')").bind(rent,game.id,player.account.id).run();
 const result=await nativeReviewList(db,bucket,admin);
 assert.equal(result.payments.length,0);assert.equal(result.history.length,2);
 assert.equal(result.history.find(x=>x.id===pid).amount_piastres,20000);
 assert.equal(result.history.find(x=>x.id===rent).amount_piastres,30000);
 assert.ok(result.history.every(x=>x.historical===1&&x.status==='approved'));
 assert.ok(!result.history.some(x=>x.id===guest));
 await assert.rejects(nativeReviewList(db,bucket,other),{code:'ADMIN_REQUIRED'});
 assert.equal((await row(db,pid)).pay_status,'approved');
 }finally{db.close()}
});

test('one-click receipt approval is admin-only, exact amount, auditable, replay-safe and refundable with real transfer reference',async()=>{
 const {db,bucket,admin,player,other}=await setup();try{
 const game=await seedGame(db,{host_pays:0,share_price:100,max_players:3}),key=await image(db,bucket,player,81);
 const booked=await nativeMatchBook(db,bucket,player,input(game,key));
 const pid=booked.participantId,internal='internal-receipt-review:'+pid;
 const direct={participantId:pid,decision:'approved',receiptReview:true,confirmedPayment:true,confirmedAmountPiastres:10000};
 await assert.rejects(nativeReviewPayment(db,bucket,other,direct),{code:'ADMIN_REQUIRED'});
 await assert.rejects(nativeReviewPayment(db,bucket,admin,{...direct,confirmedPayment:false}),{code:'PAYMENT_CONFIRMATION_REQUIRED'});
 await assert.rejects(nativeReviewPayment(db,bucket,admin,{...direct,confirmedAmountPiastres:9000}),{code:'PAYMENT_AMOUNT_MISMATCH'});
 await assert.rejects(nativeReviewPayment(db,bucket,admin,approve(pid,internal)),{code:'INVALID_REVIEW'});
 await assert.rejects(nativeReviewPayment(db,bucket,admin,{...direct,paymentReference:'made-up'}),{code:'INVALID_REVIEW'});
 assert.equal((await row(db,pid)).pay_status,'pending');
 // Exercise the same authenticated HTTP endpoint as the button.
 const env={PLAYZA_DB:db,PLAYZA_FILES:bucket,RUNTIME_SERVICE_KEY:TEST_KEY,PLAYZA_NATIVE_MATCH_ENABLED:'true',PLAYZA_WALLET_PREVIEW_ENABLED:'true'};
 const request=()=>worker.fetch(new Request('https://qa.test/account/match-review',{method:'POST',headers:{'x-playza-service-key':TEST_KEY,'x-playza-session':admin.token,'content-type':'application/json'},body:JSON.stringify(direct)}),env);
 const first=await request();assert.equal(first.status,200);assert.equal((await first.json()).status,'approved');
 const retry=await request();assert.equal(retry.status,200);assert.equal((await retry.json()).replayed,true);
 assert.equal((await row(db,pid)).pay_status,'approved');
 const audit=await db.prepare('SELECT * FROM playza_manual_match_payments WHERE participant_id=?').bind(pid).first();
 assert.equal(audit.payment_reference,internal);assert.match(audit.review_reason,/actual bank transfer reference not recorded/);assert.equal(audit.reviewed_by,admin.account.id);assert.equal(audit.receipt_key,key);
 const list=await nativeReviewList(db,bucket,admin);assert.equal(list.payments.length,0);assert.equal(list.history.find(x=>x.id===pid).payment_reference,null);
 const refund={participantId:pid,resolution:'wallet',confirmedPayment:true,confirmedAmountPiastres:10000,reason:'QA'};
 await assert.rejects(resolveRefund(db,admin,{...refund,originalPaymentReference:internal}),{code:'PAYMENT_REFERENCE_REQUIRED'});
 assert.equal((await walletAccount(db,player)).balancePiastres,0);
 await resolveRefund(db,admin,{...refund,originalPaymentReference:'QA-real-transfer-81'});
 assert.equal((await walletAccount(db,player)).balancePiastres,10000);
 }finally{db.close();}
});
