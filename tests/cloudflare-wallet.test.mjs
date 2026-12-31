import {test} from 'node:test';
import assert from 'node:assert/strict';
import {TestD1,seedAccount,seedGame,seedReceiptProvenance} from './helpers/runtime-db.mjs';
import {walletAccount,bookWithWallet,requestCancellation,adminRefundCandidates,claimExternalRefund,resolveRefund} from '../cloudflare/runtime/wallet.mjs';
import {bookGame} from '../cloudflare/runtime/games.mjs';
async function session(db,account){const hash=crypto.randomUUID();const d=new Date().toISOString();await db.prepare("INSERT INTO playza_runtime_sessions(token_hash,user_id,created_at,last_seen_at,provider) VALUES(?,?,?,?,'email')").bind(hash,account.id,d,d).run();return {account,hash};}
async function seed(db){
 const admin=await session(db,await seedAccount(db,{email:'mo.dowaik@gmail.com'}));
 const player=await session(db,await seedAccount(db));const other=await session(db,await seedAccount(db));
 return {admin,player,other};
}
async function manual(db,player,overrides={},gameOverrides={},provenance=true){
 const game=await seedGame(db,{max_players:4,share_price:100,host_pays:0,...gameOverrides});
 const p={id:crypto.randomUUID(),game_id:game.id,member_id:player.account.id,role:'player',joined_at:'2026-01-01T00:00:00Z',is_waitlisted:0,share_amount:100,pay_method:'instapay',pay_receipt_url:'legacy-receipt-'+crypto.randomUUID(),pay_status:'approved',player_name:'Synthetic player',sponsor_participant_id:null,...overrides};
 const keys=Object.keys(p);await db.prepare('INSERT INTO friendly_game_participants('+keys.join(',')+') VALUES('+keys.map(()=>'?').join(',')+')').bind(...keys.map(k=>p[k])).run();
 if(provenance&&p.member_id&&p.pay_receipt_url&&!await db.prepare('SELECT object_key FROM playza_runtime_uploads WHERE object_key=?').bind(p.pay_receipt_url).first())await seedReceiptProvenance(db,p.pay_receipt_url,p.member_id,p.id);
 return {game,p};
}
const refundInput=(p,more={})=>({participantId:p.id,resolution:'wallet',confirmedPayment:true,confirmedAmountPiastres:10000,originalPaymentReference:'bank-'+p.id,reason:'Test cancellation',...more});
const count=async(db,sql,...args)=>Number((await db.prepare(sql).bind(...args).first()).n);
test('approved transfer refunded atomically to owning player wallet; replay and fake claims blocked',async()=>{
 const db=new TestD1();try{const {admin,player,other}=await seed(db);const {p,game}=await manual(db,player);
 await assert.rejects(resolveRefund(db,other,refundInput(p)),{code:'ADMIN_REQUIRED'});
 await assert.rejects(resolveRefund(db,admin,refundInput(p,{confirmedAmountPiastres:20000})),{code:'REFUND_AMOUNT_MISMATCH'});
 await assert.rejects(resolveRefund(db,admin,refundInput(p,{confirmedPayment:false})),{code:'INVALID_REFUND'});
 await assert.rejects(requestCancellation(db,other,{participantId:p.id}),{code:'NOT_FOUND'});
 await requestCancellation(db,player,{participantId:p.id});
 assert.equal((await adminRefundCandidates(db,admin)).candidates[0].participantId,p.id);
 assert.equal((await walletAccount(db,player)).balancePiastres,0);
 const result=await resolveRefund(db,admin,refundInput(p));assert.equal(result.walletPiastres,10000);
 assert.equal((await walletAccount(db,player)).balancePiastres,10000);
 assert.equal((await walletAccount(db,other)).balancePiastres,0);
 assert.equal(await count(db,'SELECT count(*) n FROM friendly_game_participants WHERE id=?',p.id),0);
 assert.equal((await db.prepare('SELECT source_receipt_reference,participant_snapshot FROM playza_wallet_refunds WHERE participant_id=?').bind(p.id).first()).source_receipt_reference,p.pay_receipt_url);
 assert.equal((await resolveRefund(db,admin,refundInput(p))).replayed,true);
 await assert.rejects(resolveRefund(db,admin,refundInput(p,{resolution:'external',transferReference:'different',transferCompleted:true})),{code:'ALREADY_REFUNDED'});
 assert.equal((await walletAccount(db,player)).balancePiastres,10000);
 }finally{db.close();}
});
test('wallet funds cover a future match only once; refund wallet debit back to wallet only',async()=>{
 const db=new TestD1();try{const {admin,player}=await seed(db);const {p}=await manual(db,player);await resolveRefund(db,admin,refundInput(p));
 const gameA=await seedGame(db,{host_pays:0,share_price:100,max_players:3}),gameB=await seedGame(db,{host_pays:0,share_price:100,max_players:3});
 const input={gameId:gameA.id,requestId:crypto.randomUUID(),expectedAmountPiastres:10000};
 const secondInput={gameId:gameB.id,requestId:crypto.randomUUID(),expectedAmountPiastres:10000};
 await assert.rejects(bookWithWallet(db,player,{...input,expectedAmountPiastres:9000}),{code:'PRICE_CHANGED'});
 const raced=await Promise.allSettled([bookWithWallet(db,player,input),bookWithWallet(db,player,secondInput)]);
 assert.equal(raced.filter(r=>r.status==='fulfilled').length,1);
 const winner=raced.find(r=>r.status==='fulfilled').value;
 assert.equal((await walletAccount(db,player)).balancePiastres,0);
 const booked=await db.prepare('SELECT * FROM friendly_game_participants WHERE id=?').bind(winner.participantId).first();assert.equal(booked.pay_method,'wallet');assert.equal(booked.pay_status,'approved');
 const replay=await bookWithWallet(db,player,booked.game_id===gameA.id?input:secondInput);assert.equal(replay.replayed,true);
 await assert.rejects(resolveRefund(db,admin,{...refundInput(booked),originalPaymentReference:undefined,resolution:'external',transferReference:'fake',transferCompleted:true}),{code:'WALLET_REFUND_ONLY'});
 await resolveRefund(db,admin,{...refundInput(booked),originalPaymentReference:undefined});
 assert.equal((await walletAccount(db,player)).balancePiastres,10000);
 assert.equal(await count(db,"SELECT count(*) n FROM playza_wallet_entries WHERE kind='booking_debit'"),1);
 }finally{db.close();}
});
test('external transfer requires exclusive admin claim before transfer and completed confirmation, leaves wallet unchanged',async()=>{
 const db=new TestD1();try{const {admin,player}=await seed(db);const admin2=await session(db,await seedAccount(db,{email:'nayra112002@gmail.com'}));const {p}=await manual(db,player);
 const input=refundInput(p,{resolution:'external',transferReference:'outgoing-unique'});
 const claim={participantId:p.id,confirmedPayment:true,confirmedAmountPiastres:10000,originalPaymentReference:input.originalPaymentReference,reason:input.reason};
 await assert.rejects(resolveRefund(db,admin,input),{code:'TRANSFER_CONFIRMATION_REQUIRED'});
 await assert.rejects(resolveRefund(db,admin,{...input,transferCompleted:true}),{code:'EXTERNAL_REFUND_CLAIM_REQUIRED'});
 const raced=await Promise.allSettled([claimExternalRefund(db,admin,claim),claimExternalRefund(db,admin2,claim)]);
 assert.equal(raced.filter(r=>r.status==='fulfilled').length,1);
 const owner=raced[0].status==='fulfilled'?admin:admin2,other=owner===admin?admin2:admin;
 assert.equal((await adminRefundCandidates(db,other)).pendingClaims[0].ownedByMe,false);
 assert.equal((await adminRefundCandidates(db,owner)).pendingClaims[0].ownedByMe,true);
 await assert.rejects(resolveRefund(db,other,{...input,transferCompleted:true}),{code:'EXTERNAL_REFUND_CLAIM_REQUIRED'});
 await assert.rejects(resolveRefund(db,owner,refundInput(p)),{code:'EXTERNAL_REFUND_LOCKED'});
 assert.equal((await claimExternalRefund(db,owner,claim)).replayed,true);
 const result=await resolveRefund(db,owner,{...input,transferCompleted:true});assert.equal(result.externalPiastres,10000);
 assert.equal((await adminRefundCandidates(db,owner)).pendingClaims.length,0);
 await assert.rejects(claimExternalRefund(db,owner,claim),{code:'ALREADY_REFUNDED'});
 assert.equal((await walletAccount(db,player)).balancePiastres,0);
 const {p:second}=await manual(db,player);
 const next=refundInput(second);
 await claimExternalRefund(db,owner,{participantId:second.id,confirmedPayment:true,confirmedAmountPiastres:10000,originalPaymentReference:next.originalPaymentReference,reason:next.reason});
 await assert.rejects(resolveRefund(db,owner,{...next,resolution:'external',transferReference:'outgoing-unique',transferCompleted:true}),{code:'REFUND_CONFLICT'});
 assert.equal(await count(db,'SELECT count(*) n FROM friendly_game_participants WHERE id=?',second.id),1);
 }finally{db.close();}
});
test('reject unpaid, free, orphan guest, ambiguous receipt and mixed guest payment; preserve existing flows',async()=>{
 const db=new TestD1();try{const {admin,player,other}=await seed(db);
 for(const props of [{pay_status:'pending'},{share_amount:0,pay_method:null},{member_id:null},{pay_receipt_url:null},{role:'organizer'}]){
  const {p}=await manual(db,player,props);await assert.rejects(resolveRefund(db,admin,refundInput(p)));
 }
 const {p:dup}=await manual(db,player);await manual(db,other,{pay_receipt_url:dup.pay_receipt_url});
 await assert.rejects(resolveRefund(db,admin,refundInput(dup)),{code:'AMBIGUOUS_RECEIPT'});
 const {game,p}=await manual(db,player);
 await db.prepare("INSERT INTO friendly_game_participants(id,game_id,member_id,sponsor_participant_id,role,is_waitlisted,share_amount,pay_method,pay_receipt_url,pay_status) VALUES(?,?,NULL,?,'player',0,0,NULL,NULL,'approved')").bind(crypto.randomUUID(),game.id,p.id).run();
 await assert.rejects(resolveRefund(db,admin,refundInput(p)),{code:'AMBIGUOUS_GUEST_GROUP'});
 await assert.rejects(bookGame(db,player.account,{gameId:(await seedGame(db,{host_pays:0})).id,requestId:crypto.randomUUID(),paymentMethod:'wallet'}),{code:'PAYMENT_REQUIRED'});
 assert.equal((await walletAccount(db,player)).balancePiastres,0);
 }finally{db.close();}
});
test('verified sponsor and paid guests refunded as one group; disabled waitlist stays unchanged',async()=>{
 const db=new TestD1();try{const {admin,player,other}=await seed(db);const {game,p}=await manual(db,player,{}, {max_players:2});
 const guest=crypto.randomUUID();await db.prepare("INSERT INTO friendly_game_participants(id,game_id,member_id,sponsor_participant_id,role,is_waitlisted,share_amount,pay_method,pay_receipt_url,pay_status) VALUES(?,?,NULL,?,'player',0,100,'instapay',?,'approved')").bind(guest,game.id,p.id,p.pay_receipt_url).run();
 // Existing runtime intentionally refuses new waitlist inserts. Fixture models
 // a waitlisted imported row present before the migration trigger was installed.
 db.sqlite.exec('DROP TRIGGER rt_capacity_guard');
 const wait=crypto.randomUUID();await db.prepare("INSERT INTO friendly_game_participants(id,game_id,member_id,role,is_waitlisted,share_amount,pay_status,joined_at) VALUES(?,?,?,'player',1,0,'unpaid','2026-01-01T00:00:00Z')").bind(wait,game.id,other.account.id).run();
 await db.prepare("UPDATE friendly_games SET status='full' WHERE id=?").bind(game.id).run();
 await assert.rejects(resolveRefund(db,admin,refundInput(p)),{code:'REFUND_AMOUNT_MISMATCH'});
 await resolveRefund(db,admin,refundInput(p,{confirmedAmountPiastres:20000}));
 assert.equal((await walletAccount(db,player)).balancePiastres,20000);
 assert.equal(await count(db,'SELECT count(*) n FROM friendly_game_participants WHERE id IN (?,?)',p.id,guest),0);
 assert.deepEqual({...await db.prepare('SELECT is_waitlisted,share_amount,pay_status FROM friendly_game_participants WHERE id=?').bind(wait).first()},{is_waitlisted:1,share_amount:0,pay_status:'unpaid'});
 assert.equal((await db.prepare('SELECT status FROM friendly_games WHERE id=?').bind(game.id).first()).status,'open');
 }finally{db.close();}
});
test('wallet-sponsored group uses exact approved group amount and restores the full debit',async()=>{
 const db=new TestD1();try{const {admin,player}=await seed(db);
 const {p:first}=await manual(db,player),{p:second}=await manual(db,player);
 await resolveRefund(db,admin,refundInput(first));await resolveRefund(db,admin,refundInput(second));
 const game=await seedGame(db,{host_pays:0,share_price:100,max_players:4});
 const input={gameId:game.id,requestId:crypto.randomUUID(),expectedAmountPiastres:20000,guests:[{name:'Synthetic guest'}]};
 const result=await bookWithWallet(db,player,input);
 assert.equal((await walletAccount(db,player)).balancePiastres,0);
 assert.equal(await count(db,"SELECT count(*) n FROM friendly_game_participants WHERE (id=? OR sponsor_participant_id=?) AND pay_method='wallet' AND pay_status='approved'",result.participantId,result.participantId),2);
 await resolveRefund(db,admin,{participantId:result.participantId,resolution:'wallet',confirmedPayment:true,confirmedAmountPiastres:20000,reason:'Synthetic group cancellation'});
 assert.equal((await walletAccount(db,player)).balancePiastres,20000);
 assert.equal(await count(db,'SELECT count(*) n FROM friendly_game_participants WHERE id=? OR sponsor_participant_id=?',result.participantId,result.participantId),0);
 }finally{db.close();}
});
test('legacy approval without exact private receipt provenance cannot request, claim or credit a refund',async()=>{
 const db=new TestD1();try{const {admin,player}=await seed(db);
 const {p}=await manual(db,player,{}, {},false);
 const request=refundInput(p);const claim={participantId:p.id,confirmedPayment:true,confirmedAmountPiastres:10000,originalPaymentReference:request.originalPaymentReference,reason:request.reason};
 await assert.rejects(requestCancellation(db,player,{participantId:p.id}),{code:'RECEIPT_PROVENANCE_REQUIRED'});
 await assert.rejects(claimExternalRefund(db,admin,claim),{code:'RECEIPT_PROVENANCE_REQUIRED'});
 await assert.rejects(resolveRefund(db,admin,request),{code:'RECEIPT_PROVENANCE_REQUIRED'});
 await db.prepare('INSERT INTO playza_runtime_uploads(object_key,owner_id,content_type,byte_length,created_at) VALUES(?,?,?,?,?)').bind(p.pay_receipt_url,player.account.id,'image/jpeg',100,new Date().toISOString()).run();
 await assert.rejects(resolveRefund(db,admin,request),{code:'RECEIPT_PROVENANCE_REQUIRED'});
 await db.prepare('INSERT INTO playza_runtime_receipt_hashes(object_key,owner_id,sha256) VALUES(?,?,?)').bind(p.pay_receipt_url,player.account.id,'a'.repeat(64)).run();
 await assert.rejects(resolveRefund(db,admin,request),{code:'RECEIPT_PROVENANCE_REQUIRED'});
 await db.prepare('INSERT INTO playza_runtime_receipt_claims(object_key,participant_id,user_id) VALUES(?,?,?)').bind(p.pay_receipt_url,crypto.randomUUID(),player.account.id).run();
 await assert.rejects(resolveRefund(db,admin,request),{code:'RECEIPT_PROVENANCE_REQUIRED'});
 assert.equal((await walletAccount(db,player)).balancePiastres,0);
 assert.equal(await count(db,'SELECT count(*) n FROM friendly_game_participants WHERE id=?',p.id),1);
 }finally{db.close();}
});
test('distinct payer groups with identical verified receipt bytes are blocked even under different object keys',async()=>{
 const db=new TestD1();try{const {admin,player,other}=await seed(db);
 const {p:a}=await manual(db,player),{p:b}=await manual(db,other,{}, {},false);
 const digest=(await db.prepare('SELECT sha256 FROM playza_runtime_receipt_hashes WHERE object_key=?').bind(a.pay_receipt_url).first()).sha256;
 await seedReceiptProvenance(db,b.pay_receipt_url,b.member_id,b.id,digest);
 await assert.rejects(resolveRefund(db,admin,refundInput(a)),{code:'AMBIGUOUS_RECEIPT'});
 await assert.rejects(resolveRefund(db,admin,refundInput(b)),{code:'AMBIGUOUS_RECEIPT'});
 const request=refundInput(a);await assert.rejects(claimExternalRefund(db,admin,{participantId:a.id,confirmedPayment:true,confirmedAmountPiastres:10000,originalPaymentReference:request.originalPaymentReference,reason:request.reason}),{code:'AMBIGUOUS_RECEIPT'});
 assert.equal((await walletAccount(db,player)).balancePiastres,0);
 }finally{db.close();}
});
test('old refund archive matches both migrated prefix and bare original receipt even with a changed participant ID',async()=>{
 const db=new TestD1();try{const {admin,player}=await seed(db);
 const bare='legacy/'+crypto.randomUUID()+'.jpg',full='game-fee-receipts/'+bare;
 const {p}=await manual(db,player,{pay_receipt_url:full});
 await db.prepare('INSERT INTO game_waitlist_refund_records(id,participant_id,receipt_url) VALUES(?,?,?)').bind(crypto.randomUUID(),crypto.randomUUID(),bare).run();
 await assert.rejects(resolveRefund(db,admin,refundInput(p)),{code:'REFUND_PREVIOUSLY_RECORDED'});
 assert.equal((await walletAccount(db,player)).balancePiastres,0);
 }finally{db.close();}
});
test('metadata or claim changes between verification and commit cannot credit or reserve external transfer',async()=>{
 const db=new TestD1();try{const {admin,player}=await seed(db);
 const {p:a}=await manual(db,player),{p:b}=await manual(db,player);
 const original=db.batch.bind(db);let target=a;
 db.batch=async(statements)=>{if(target){const key=target.pay_receipt_url;target=null;await db.prepare('DELETE FROM playza_runtime_receipt_claims WHERE object_key=?').bind(key).run();}return original(statements);};
 await assert.rejects(resolveRefund(db,admin,refundInput(a)),{code:'REFUND_CONFLICT'});
 target=b;const r=refundInput(b);await assert.rejects(claimExternalRefund(db,admin,{participantId:b.id,confirmedPayment:true,confirmedAmountPiastres:10000,originalPaymentReference:r.originalPaymentReference,reason:r.reason}),{code:'EXTERNAL_REFUND_LOCKED'});
 assert.equal(await count(db,'SELECT count(*) n FROM playza_wallet_refunds'),0);
 assert.equal(await count(db,'SELECT count(*) n FROM playza_wallet_external_claims'),0);
 assert.equal((await walletAccount(db,player)).balancePiastres,0);
 assert.equal(await count(db,'SELECT count(*) n FROM friendly_game_participants WHERE id IN (?,?)',a.id,b.id),2);
 }finally{db.close();}
});
