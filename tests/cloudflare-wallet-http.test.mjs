import assert from 'node:assert/strict';
import {test} from 'node:test';
import worker from '../cloudflare/auth-preview-worker.mjs';
import {issueSession} from '../cloudflare/runtime/auth.mjs';
import {TestD1,TEST_KEY,seedAccount,seedGame} from './helpers/runtime-db.mjs';
test('preview gate, authenticated player and admin HTTP paths, cancellation and wallet booking',async()=>{
 const db=new TestD1();try{
 const admin=await seedAccount(db,{email:'mo.dowaik@gmail.com'}),player=await seedAccount(db);
 const adminToken=(await issueSession(db,{userId:admin.id,verifiedHash:admin.encrypted_password})).token;
 const memberToken=(await issueSession(db,{userId:player.id,verifiedHash:player.encrypted_password})).token;
 const env={PLAYZA_DB:db,RUNTIME_SERVICE_KEY:TEST_KEY,PLAYZA_WALLET_PREVIEW_ENABLED:'false'};
 const req=(path,token,body,key=TEST_KEY)=>worker.fetch(new Request('https://example.test/account/'+path,{method:body?'POST':'GET',headers:{'x-playza-service-key':key,...(token?{'x-playza-session':token}:{}),...(body?{'content-type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})}),env);
 assert.equal((await req('wallet',memberToken)).status,404);
 env.PLAYZA_WALLET_PREVIEW_ENABLED='true';
 assert.equal((await req('wallet',memberToken,undefined,'wrong')).status,404);
 assert.equal((await req('wallet',null)).status,401);
 assert.equal((await req('wallet-refunds',memberToken)).status,403);
 const game=await seedGame(db,{host_pays:0,share_price:100,max_players:3});
 const participantId=crypto.randomUUID();
 await db.prepare("INSERT INTO friendly_game_participants(id,game_id,member_id,role,is_waitlisted,share_amount,pay_method,pay_receipt_url,pay_status,player_name) VALUES(?,?,?,'player',0,100,'instapay','verified-synthetic-receipt','approved','QA player')").bind(participantId,game.id,player.id).run();
 assert.equal((await req('wallet-cancel-request',memberToken,{participantId})).status,200);
 const candidates=await (await req('wallet-refunds',adminToken)).json();assert.equal(candidates.candidates[0].participantId,participantId);
 const refund={participantId,resolution:'wallet',confirmedPayment:true,confirmedAmountPiastres:10000,originalPaymentReference:'synthetic-original-reference',reason:'Test'};
 assert.equal((await req('wallet-refund',memberToken,refund)).status,403);
 assert.equal((await req('wallet-refund',adminToken,refund)).status,200);
 const account=await (await req('wallet',memberToken)).json();assert.equal(account.balancePiastres,10000);assert.equal(account.refunds.length,1);assert.equal(account.refunds[0].original_payment_reference,undefined);
 const game2=await seedGame(db,{host_pays:0,share_price:100,max_players:3});
 assert.equal((await req('wallet-book',memberToken,{gameId:game2.id,requestId:crypto.randomUUID(),expectedAmountPiastres:10000})).status,200);
 assert.equal((await (await req('wallet',memberToken)).json()).balancePiastres,0);
 const game3=await seedGame(db,{host_pays:0,share_price:100,max_players:3});const second=crypto.randomUUID();
 await db.prepare("INSERT INTO friendly_game_participants(id,game_id,member_id,role,is_waitlisted,share_amount,pay_method,pay_receipt_url,pay_status) VALUES(?,?,?,'player',0,100,'instapay','verified-synthetic-receipt-2','approved')").bind(second,game3.id,player.id).run();
 const claim={participantId:second,confirmedPayment:true,confirmedAmountPiastres:10000,originalPaymentReference:'synthetic-original-reference-2',reason:'Test'};
 assert.equal((await req('wallet-refund-claim',memberToken,claim)).status,403);
 assert.equal((await req('wallet-refund-claim',adminToken,claim)).status,200);
 const ext={...claim,resolution:'external',transferReference:'synthetic-outgoing-2',transferCompleted:true};
 assert.equal((await req('wallet-refund',adminToken,ext)).status,200);
 assert.equal((await (await req('wallet-refunds',adminToken)).json()).pendingClaims.length,0);
 }finally{db.close();}
});
