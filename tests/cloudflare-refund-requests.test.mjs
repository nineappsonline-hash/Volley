import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {TestD1,TestR2,TEST_KEY,seedAccount,seedGame,seedReceiptProvenance} from './helpers/runtime-db.mjs';
import {issueSession} from '../cloudflare/runtime/auth.mjs';
import worker from '../cloudflare/auth-preview-worker.mjs';
import {walletAccount,bookWithWallet,requestCancellation,playerRefundRequests,adminRefundRequests,manageRefundRequest,uploadRefundProof,readRefundProof,claimExternalRefund,resolveRefund} from '../cloudflare/runtime/wallet.mjs';
const count=async(db,sql,...args)=>Number((await db.prepare(sql).bind(...args).first()).n);
async function makeSession(db,overrides={}){
 const account=await seedAccount(db,overrides),token=(await issueSession(db,{userId:account.id,verifiedHash:account.encrypted_password})).token;
 const row=await db.prepare('SELECT token_hash FROM playza_runtime_sessions WHERE user_id=?').bind(account.id).first();
 return {account,token,hash:row.token_hash};
}
async function seed(db){
 const admin=await makeSession(db,{email:'mo.dowaik@gmail.com'}),admin2=await makeSession(db,{email:'nayra112002@gmail.com'}),player=await makeSession(db),other=await makeSession(db);
 return {admin,admin2,player,other};
}
async function booking(db,player,gameOverrides={},payMethod='instapay'){
 const game=await seedGame(db,{max_players:3,share_price:100,host_pays:0,...gameOverrides});
 const p={id:crypto.randomUUID(),game_id:game.id,member_id:player.account.id,role:'player',joined_at:'2026-01-01T00:00:00Z',is_waitlisted:0,share_amount:100,pay_method:payMethod,pay_receipt_url:'synthetic-receipt-'+crypto.randomUUID(),pay_status:'approved',player_name:'Synthetic payer',sponsor_participant_id:null};
 const keys=Object.keys(p);await db.prepare('INSERT INTO friendly_game_participants('+keys.join(',')+') VALUES('+keys.map(()=>'?').join(',')+')').bind(...keys.map(k=>p[k])).run();
 await seedReceiptProvenance(db,p.pay_receipt_url,player.account.id,p.id);return {game,p};
}
const walletInput=p=>({participantId:p.id,resolution:'wallet'});
const externalInput=p=>({participantId:p.id,resolution:'external',destinationKind:'instapay',destinationNumber:'01000000000'});
const approval=(p,ref='synthetic-original-'+p.id)=>({participantId:p.id,action:'approve',confirmedPayment:true,confirmedAmountPiastres:10000,originalPaymentReference:ref});
const finish=(p,ref='synthetic-outgoing-'+p.id)=>({participantId:p.id,action:'finish',transferCompleted:true,transferReference:ref});
function cairoTime(delta){
 const local=new Date(Date.now()+delta);
 const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Cairo',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).formatToParts(local).map(x=>[x.type,x.value]));
 return {game_date:parts.year+'-'+parts.month+'-'+parts.day,start_time:parts.hour+':'+parts.minute+':'+parts.second};
}
test('player chooses refund, exact amount and cutoff; ownership and legacy safety',async()=>{
 const db=new TestD1();try{const {admin,player,other}=await seed(db);
 const {p:within}=await booking(db,player,cairoTime(31*60*1000)),{p:late}=await booking(db,player,cairoTime(29*60*1000));
 await assert.rejects(requestCancellation(db,other,walletInput(within)),{code:'NOT_FOUND'});
 await assert.rejects(requestCancellation(db,player,{...externalInput(within),destinationNumber:'0100'}),{code:'INVALID_REFUND_DESTINATION'});
 await assert.rejects(requestCancellation(db,player,walletInput(late)),{code:'CONTACT_ADMIN'});
 await requestCancellation(db,player,externalInput(within));assert.equal((await requestCancellation(db,player,externalInput(within))).replayed,true);
 await assert.rejects(requestCancellation(db,player,{...externalInput(within),destinationKind:'e_wallet'}),{code:'REFUND_REQUEST_EXISTS'});
 const q=(await playerRefundRequests(db,player)).requests[0];assert.equal(q.destinationNumber,'01000000000');assert.equal(q.totalPiastres,10000);assert.equal(q.status,'pending');
 assert.equal((await playerRefundRequests(db,other)).requests.length,0);
 await assert.rejects(adminRefundRequests(db,player),{code:'ADMIN_REQUIRED'});
 assert.equal((await adminRefundRequests(db,admin)).requests[0].participantId,within.id);
 const legacy={...approval(within)};delete legacy.action;legacy.reason='Synthetic';await assert.rejects(claimExternalRefund(db,admin,legacy),{code:'REFUND_REQUEST_USE_ADMIN_QUEUE'});
 await assert.rejects(resolveRefund(db,admin,{...legacy,resolution:'wallet'}),{code:'REFUND_REQUEST_USE_ADMIN_QUEUE'});
 assert.equal(await count(db,'SELECT count(*) n FROM friendly_game_participants WHERE id=?',within.id),1);
 await assert.rejects(db.prepare('DELETE FROM friendly_game_participants WHERE id=?').bind(within.id).run(),/PAYMENT_REVIEW_OR_REFUND_REQUIRED/);
 }finally{db.close();}
});
test('wallet approval after kickoff restores balance atomically; rebooking and wallet-only destination',async()=>{
 const db=new TestD1();try{const {admin,player}=await seed(db);const {p,game}=await booking(db,player);
 await requestCancellation(db,player,walletInput(p));
 // Advance game's scheduled time and lifecycle after the originally valid
 // request to demonstrate that the admin cutoff is not a click-time cutoff.
 const past=cairoTime(-60*60*1000);await db.prepare("UPDATE friendly_games SET game_date=?,start_time=?,status='completed' WHERE id=?").bind(past.game_date,past.start_time,game.id).run();
 await manageRefundRequest(db,admin,approval(p));assert.equal((await walletAccount(db,player)).balancePiastres,10000);assert.equal(await count(db,'SELECT count(*) n FROM friendly_game_participants WHERE id=?',p.id),0);
 assert.equal((await playerRefundRequests(db,player)).requests[0].status,'completed');
 await assert.rejects(manageRefundRequest(db,admin,approval(p)),{code:'REFUND_ALREADY_REVIEWED'});
 const next=await seedGame(db,{host_pays:0,share_price:100,max_players:3});
 const result=await bookWithWallet(db,player,{gameId:next.id,requestId:crypto.randomUUID(),expectedAmountPiastres:10000});
 await assert.rejects(requestCancellation(db,player,externalInput({id:result.participantId})),{code:'WALLET_REFUND_ONLY'});
 await requestCancellation(db,player,walletInput({id:result.participantId}));
 const credit=approval({id:result.participantId});delete credit.originalPaymentReference;await manageRefundRequest(db,admin,credit);
 assert.equal((await walletAccount(db,player)).balancePiastres,10000);
 }finally{db.close();}
});
test('external approval reserves exclusive claim and atomically releases payer group; optional proof and exact transfer reference',async()=>{
 const db=new TestD1(),bucket=new TestR2();try{const {admin,admin2,player,other}=await seed(db);const {p,game}=await booking(db,player);
 const guestId=crypto.randomUUID();await db.prepare("INSERT INTO friendly_game_participants(id,game_id,member_id,sponsor_participant_id,role,is_waitlisted,share_amount,pay_method,pay_receipt_url,pay_status) VALUES(?,?,NULL,?,'player',0,100,'instapay',?,'approved')").bind(guestId,game.id,p.id,p.pay_receipt_url).run();
 await requestCancellation(db,player,externalInput(p));const approve={...approval(p),confirmedAmountPiastres:20000};
 const raced=await Promise.allSettled([manageRefundRequest(db,admin,approve),manageRefundRequest(db,admin2,approve)]);
 assert.equal(raced.filter(x=>x.status==='fulfilled').length,1);
 const winner=raced[0].status==='fulfilled'?admin:admin2,loser=winner===admin?admin2:admin;
 assert.equal(await count(db,'SELECT count(*) n FROM friendly_game_participants WHERE id IN (?,?)',p.id,guestId),0);
 assert.equal(await count(db,'SELECT count(*) n FROM playza_wallet_external_claims WHERE participant_id=?',p.id),1);
 assert.equal(await count(db,'SELECT count(*) n FROM playza_wallet_refunds WHERE participant_id=?',p.id),0);
 assert.equal((await playerRefundRequests(db,player)).requests[0].status,'approved');
 await assert.rejects(manageRefundRequest(db,loser,finish(p)),{code:'EXTERNAL_REFUND_CLAIM_REQUIRED'});
 await assert.rejects(manageRefundRequest(db,winner,{...finish(p),transferCompleted:false}),{code:'TRANSFER_CONFIRMATION_REQUIRED'});
 await assert.rejects(manageRefundRequest(db,winner,{...finish(p),transferReference:approve.originalPaymentReference}),{code:'EXTERNAL_REFUND_CLAIM_REQUIRED'});
 const bytes=new Uint8Array([137,80,78,71,13,10,26,10,1,2,3]);
 const req=new Request('https://example.test',{method:'PUT',body:bytes,headers:{'content-type':'image/png'}});
 await assert.rejects(uploadRefundProof(db,bucket,player,p.id,req.clone()),{code:'ADMIN_REQUIRED'});
 await uploadRefundProof(db,bucket,winner,p.id,req);
 await assert.rejects(readRefundProof(db,bucket,player,p.id),{code:'NOT_FOUND'});
 await assert.rejects(readRefundProof(db,bucket,other,p.id),{code:'NOT_FOUND'});
 await manageRefundRequest(db,winner,finish(p));assert.equal((await manageRefundRequest(db,winner,finish(p))).replayed,true);
 const done=(await playerRefundRequests(db,player)).requests[0];assert.equal(done.status,'completed');assert.equal(done.hasProof,true);
 const proof=await readRefundProof(db,bucket,player,p.id,true);assert.equal(proof.headers.get('content-type'),'image/png');assert.match(proof.headers.get('content-disposition'),/^attachment/);assert.deepEqual(new Uint8Array(await proof.arrayBuffer()),bytes);
 assert.equal((await walletAccount(db,player)).balancePiastres,0);
 const {p:next}=await booking(db,player);await requestCancellation(db,player,{...externalInput(next),destinationKind:'e_wallet'});await manageRefundRequest(db,winner,approval(next));await assert.rejects(manageRefundRequest(db,winner,finish(next,'synthetic-outgoing-'+p.id)),{code:'REFUND_CONFLICT'});
 await manageRefundRequest(db,winner,finish(next));assert.equal((await playerRefundRequests(db,player)).requests.find(r=>r.participantId===next.id).hasProof,false);
 }finally{db.close();}
});
test('reject leaves paid seat intact, prevents accidental old admin refund and exposes rejection reason',async()=>{
 const db=new TestD1();try{const {admin,player}=await seed(db);const {p}=await booking(db,player);await requestCancellation(db,player,walletInput(p));
 await assert.rejects(manageRefundRequest(db,admin,{participantId:p.id,action:'reject',reason:''}),{code:'REFUND_REASON_REQUIRED'});
 await manageRefundRequest(db,admin,{participantId:p.id,action:'reject',reason:'Synthetic reason'});
 assert.equal((await playerRefundRequests(db,player)).requests[0].rejectionReason,'Synthetic reason');
 assert.equal(await count(db,'SELECT count(*) n FROM friendly_game_participants WHERE id=?',p.id),1);
 await assert.rejects(manageRefundRequest(db,admin,approval(p)),{code:'REFUND_ALREADY_REVIEWED'});
 }finally{db.close();}
});
test('HTTP routes enforce feature gate, service key, admin role and private proof after completion',async()=>{
 const db=new TestD1(),bucket=new TestR2();try{const {admin,player,other}=await seed(db);const {p}=await booking(db,player);
 const env={PLAYZA_DB:db,PLAYZA_FILES:bucket,RUNTIME_SERVICE_KEY:TEST_KEY,PLAYZA_WALLET_PREVIEW_ENABLED:'true'};
 const call=(path,s,method='GET',body=null,type='application/json',key=TEST_KEY)=>worker.fetch(new Request('https://example.test/account/'+path,{method,headers:{'x-playza-service-key':key,...(s?{'x-playza-session':s.token}:{}),...(body?{'content-type':type}:{})},...(body?{body:type==='application/json'?JSON.stringify(body):body}:{})}),env);
 assert.equal((await call('refund-requests',null)).status,401);
 assert.equal((await call('admin-refund-requests',player)).status,403);
 env.PLAYZA_WALLET_PREVIEW_ENABLED='false';assert.equal((await call('refund-requests',player)).status,404);env.PLAYZA_WALLET_PREVIEW_ENABLED='true';
 assert.equal((await call('wallet-cancel-request',player,'POST',externalInput(p))).status,200);
 assert.equal((await call('admin-refund-requests',admin,'POST',approval(p))).status,200);
 const bytes=new Uint8Array([255,216,255,1,2,3]);
 const path='refund-proof?participantId='+p.id;
 assert.equal((await call(path,other)).status,404);
 assert.equal((await call(path,admin,'PUT',bytes,'image/jpeg')).status,201);
 assert.equal((await call(path,player)).status,404);
 assert.equal((await call('admin-refund-requests',admin,'POST',finish(p))).status,200);
 assert.equal((await call(path,player)).status,200);
 assert.equal((await call(path,other)).status,404);
 assert.equal((await call(path,player,'GET',null,'application/json','wrong')).status,404);
 }finally{db.close();}
});

test('exact 30-minute boundary and Cairo summer DST use server time, not local browser time',async()=>{
 const db=new TestD1(),RealDate=Date;let clock=RealDate.parse('2027-06-01T17:30:00.000Z');
 try{const {player}=await seed(db);
 const {p:at}=await booking(db,player,{game_date:'2027-06-01',start_time:'21:00:00'});
 const {p:after}=await booking(db,player,{game_date:'2027-06-01',start_time:'21:00:00'});
 globalThis.Date=class extends RealDate{constructor(...a){super(...(a.length?a:[clock]));}static now(){return clock;}};
 await requestCancellation(db,player,walletInput(at));assert.equal((await playerRefundRequests(db,player)).requests[0].cutoffAt,'2027-06-01T17:30:00.000Z');
 clock+=1;await assert.rejects(requestCancellation(db,player,walletInput(after)),{code:'CONTACT_ADMIN'});
 }finally{globalThis.Date=RealDate;db.close();}
});

test('approved external liability blocks owner payout until transfer completion and new seats can be booked',async()=>{
 const db=new TestD1();try{for(const file of ['0012_native_organizer_rent.sql','0014_native_training.sql','0015_native_training_ledger.sql','0016_native_training_media.sql','0017_native_shop.sql','0018_native_owner_rentals.sql'])db.sqlite.exec(readFileSync(new URL('../cloudflare/migrations/'+file,import.meta.url),'utf8'));
 const {admin,player,other,admin2}=await seed(db);const sport=crypto.randomUUID(),venue=crypto.randomUUID();
 await db.prepare("INSERT INTO sports(id,name) VALUES(?,'Volleyball')").bind(sport).run();
 await db.prepare("INSERT INTO venues(id,sport_id,name,approval_status,owner_profile_id,court_count,working_hours,unavailable_slots,blocked_dates,court_availability) VALUES(?,?,'Fixture Court','approved',?,1,'[]','[]','[]','[]')").bind(venue,sport,other.account.id).run();
 const {p,game}=await booking(db,player,{playground_id:venue,creator_id:admin.account.id,booking_total:200,owner_rental_total:80,max_players:3});
 await db.prepare('INSERT INTO playza_native_game_creation_requests(user_id,request_id,game_id,input_hash,created_at) VALUES(?,?,?,?,?)').bind(admin.account.id,crypto.randomUUID(),game.id,'a'.repeat(64),new Date().toISOString()).run();
 await requestCancellation(db,player,externalInput(p));await manageRefundRequest(db,admin,approval(p));
 assert.equal(await count(db,'SELECT count(*) n FROM friendly_game_participants WHERE id=?',p.id),0);
 for(const user of [other,admin2]){
  await db.prepare("INSERT INTO friendly_game_participants(id,game_id,member_id,role,is_waitlisted,share_amount,pay_status) VALUES(?,?,?,'player',0,100,'approved')").bind(crypto.randomUUID(),game.id,user.account.id).run();
 }
 assert.equal(await count(db,'SELECT count(*) n FROM court_owner_payouts WHERE game_id=?',game.id),0);
 await manageRefundRequest(db,admin,finish(p));
 assert.equal(await count(db,'SELECT count(*) n FROM court_owner_payouts WHERE game_id=?',game.id),1);
 }finally{db.close();}
});
