import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../cloudflare/runtime-worker.mjs';
import { passwordLogin } from '../src/lib/cloudflare/password-login.mjs';
import { runtimeCheckoutUrl,runtimePaymentConfig } from '../src/lib/cloudflare/checkout.mjs';
import { reservationPlan,cairoStart } from '../cloudflare/runtime/games.mjs';
import { TestD1,TestR2,TEST_KEY,PASSWORD,seedAccount,seedGame } from './helpers/runtime-db.mjs';

function harness(){
  const db=new TestD1(),bucket=new TestR2(),env={PLAYZA_DB:db,PLAYZA_FILES:bucket,RUNTIME_SERVICE_KEY:TEST_KEY};
  const call=async(path,{method='POST',body={},token,key=TEST_KEY,binary}={})=>worker.fetch(new Request('https://validation.invalid'+path,{method,
    headers:{...(key?{'x-playza-service-key':key}:{}),...(token?{'x-playza-session':token}:{}),'content-type':binary?'image/png':'application/json'},
    ...(!['GET','HEAD'].includes(method)?{body:binary??JSON.stringify(body)}:{})}),env);
  const gateway=async(path,body)=>{const r=await call(path,{body});const d=await r.json();if(!r.ok)throw Object.assign(new Error(d.error),{status:r.status});return d;};
  const login=async(account,password=PASSWORD)=>passwordLogin({email:account.email,password,ipHash:'b'.repeat(64)},gateway);
  const join=async(account,game,extra={})=>{const result=await login(account);return call('/games/join',{token:result.session.token,body:{gameId:game.id,requestId:crypto.randomUUID(),guests:[],...extra}});};
  return {db,bucket,call,gateway,login,join};
}
const booking=(game,extra={})=>({gameId:game.id,requestId:crypto.randomUUID(),guests:[],...extra});

test('password login uses existing hashes and revocable sessions; inactive academy membership does not block login',async()=>{
  const h=harness();try{
    const a=await seedAccount(h.db),result=await h.login(a);assert.equal(result.status,200);
    const row=await h.db.prepare('SELECT token_hash FROM playza_runtime_sessions').first();assert.notEqual(row.token_hash,result.session.token);
    const me=await h.call('/session',{method:'GET',token:result.session.token});assert.equal(me.status,200);
    const data=await me.json();assert.equal(data.user.id,a.id);assert.equal(data.profile.is_active,false);assert.equal(JSON.stringify(data).includes('encrypted_password'),false);
    assert.equal((await h.call('/logout',{token:result.session.token})).status,200);
    assert.equal((await h.call('/session',{method:'GET',token:result.session.token})).status,401);
    assert.equal(JSON.parse((await h.db.prepare('SELECT record_json FROM _playza_auth_users').first()).record_json).encrypted_password,a.encrypted_password);
  }finally{h.db.close();}
});
test('bad passwords, unknown emails, user metadata admin claims and bans do not grant access',async()=>{
  const h=harness();try{
    const a=await seedAccount(h.db,{raw_user_meta_data:{role:'super_admin'}});
    assert.equal((await h.login(a,'wrong')).status,401);
    assert.equal((await h.login({email:'missing@example.test'})).status,401);
    const good=await h.login(a);assert.notEqual(good.session.user.app_metadata.role,'super_admin');
    await h.db.prepare('UPDATE _playza_auth_users SET record_json=? WHERE id=?').bind(JSON.stringify({...a,banned_until:'2099-01-01T00:00:00Z'}),a.id).run();
    assert.equal((await h.call('/session',{method:'GET',token:good.session.token})).status,403);
    assert.equal((await h.login(a)).status,401);
    assert.equal((await h.call('/internal/auth/session',{body:{userId:a.id,verifiedHash:a.encrypted_password}})).status,401);
  }finally{h.db.close();}
});
test('brute force is limited before another password hash is returned',async()=>{
  const h=harness();try{
    const a=await seedAccount(h.db);
    for(let i=0;i<10;i++)assert.equal((await h.login(a,'wrong')).status,401);
    await assert.rejects(h.login(a),error=>error.status===429);
  }finally{h.db.close();}
});
test('internal credential and archive routes require the server secret; a session alone cannot invoke them',async()=>{
  const h=harness();try{
    const a=await seedAccount(h.db),session=(await h.login(a)).session;
    for(const path of ['/internal/auth/password-account','/internal/auth/session','/internal/payments/settle','/_playza_auth_users']){
      assert.equal((await h.call(path,{key:null,token:session.token})).status,404);
      assert.equal((await h.call(path,{key:'wrong',token:session.token})).status,404);
    }
    assert.equal((await h.call('/rest/v1/profiles',{method:'GET',token:session.token})).status,404);
  }finally{h.db.close();}
});
test('simultaneous requests cannot take the last seat twice',async()=>{
  const h=harness();try{
    const a=await seedAccount(h.db),b=await seedAccount(h.db),g=await seedGame(h.db,{max_players:1});
    const [ra,rb]=await Promise.all([h.join(a,g),h.join(b,g)]);
    assert.deepEqual([ra.status,rb.status].sort(),[200,409]);
    assert.equal((await h.db.prepare('SELECT count(*) n FROM friendly_game_participants').first()).n,1);
    assert.equal((await h.db.prepare('SELECT count(*) n FROM playza_runtime_booking_requests').first()).n,1);
  }finally{h.db.close();}
});
test('guest group reservations roll back entirely when there are insufficient seats',async()=>{
  const h=harness();try{
    const a=await seedAccount(h.db),g=await seedGame(h.db,{max_players:1});
    assert.equal((await h.join(a,g,{guests:[{name:'Guest'}]})).status,409);
    for(const table of ['friendly_game_participants','playza_runtime_booking_requests','playza_runtime_outbox'])assert.equal((await h.db.prepare(`SELECT count(*) n FROM ${table}`).first()).n,0);
  }finally{h.db.close();}
});
test('booking idempotency prevents duplicates and rejects reused keys with changed input',async()=>{
  const h=harness();try{
    const a=await seedAccount(h.db),g=await seedGame(h.db),session=(await h.login(a)).session,input=booking(g);
    const r1=await h.call('/games/join',{token:session.token,body:input}),r2=await h.call('/games/join',{token:session.token,body:input});
    assert.equal(r1.status,200);assert.equal(r2.status,200);assert.equal((await r2.json()).replayed,true);
    const conflict=await h.call('/games/join',{token:session.token,body:{...input,guests:[{name:'Changed'}]}});assert.equal(conflict.status,409);
    assert.equal((await h.db.prepare('SELECT count(*) n FROM friendly_game_participants').first()).n,1);
  }finally{h.db.close();}
});
test('private invites, publication, gender and age criteria cannot be bypassed',async()=>{
  const h=harness();try{
    const a=await seedAccount(h.db);
    const privateGame=await seedGame(h.db,{is_public:0});assert.equal((await h.join(a,privateGame)).status,403);
    assert.equal((await h.join(a,privateGame,{inviteCode:'private42'})).status,200);
    assert.equal((await h.join(a,await seedGame(h.db,{creation_payment_approved:0}))).status,409);
    assert.equal((await h.join(a,await seedGame(h.db,{gender:'female'}))).status,409);
    assert.equal((await h.join(a,await seedGame(h.db,{max_age:10}))).status,409);
    assert.equal((await h.join(a,await seedGame(h.db),{userId:crypto.randomUUID()})).status,400);
  }finally{h.db.close();}
});
test('game edits after validation cannot insert a stale reservation',async()=>{
  const h=harness();try{
    const a=await seedAccount(h.db),g=await seedGame(h.db),plan=await reservationPlan(h.db,a,booking(g));
    await h.db.prepare('UPDATE friendly_games SET host_pays=0,share_price=500 WHERE id=?').bind(g.id).run();
    await assert.rejects(h.db.batch(plan.commands));
    assert.equal((await h.db.prepare('SELECT count(*) n FROM friendly_game_participants').first()).n,0);
    assert.equal((await h.db.prepare('SELECT count(*) n FROM playza_runtime_booking_requests').first()).n,0);
  }finally{h.db.close();}
});
test('new receipts are private, owned, validated and cannot pay two bookings',async()=>{
  const h=harness();try{
    const a=await seedAccount(h.db),b=await seedAccount(h.db),sa=(await h.login(a)).session,sb=(await h.login(b)).session;
    assert.equal((await h.call('/uploads/receipt',{method:'PUT',token:sa.token,binary:new TextEncoder().encode('<html>bad</html>')})).status,415);
    const uploaded=await h.call('/uploads/receipt',{method:'PUT',token:sa.token,binary:new Uint8Array([137,80,78,71,13,10,26,10,0])});assert.equal(uploaded.status,201);
    const {key}=await uploaded.json();assert.equal((await h.call('/uploads/receipt?key='+encodeURIComponent(key),{method:'GET',token:sb.token})).status,404);
    assert.equal((await h.call('/uploads/receipt?key='+encodeURIComponent(key),{method:'GET',token:sa.token})).status,200);
    const g=await seedGame(h.db,{host_pays:0});assert.equal((await h.join(b,g,{paymentMethod:'instapay',receiptKey:key})).status,403);
    const first=await h.join(a,g,{paymentMethod:'instapay',receiptKey:key});assert.equal(first.status,200);
    const g2=await seedGame(h.db,{host_pays:0});assert.equal((await h.join(a,g2,{paymentMethod:'instapay',receiptKey:key})).status,409);
    assert.equal((await h.db.prepare('SELECT count(*) n FROM friendly_game_participants WHERE game_id=?').bind(g2.id).first()).n,0);
    assert.equal((await h.db.prepare('SELECT pay_status FROM friendly_game_participants WHERE game_id=?').bind(g.id).first()).pay_status,'pending');
  }finally{h.db.close();}
});
test('card checkout uses server prices; callbacks are idempotent and transaction IDs cannot pay a second order',async()=>{
  const h=harness();try{
    const a=await seedAccount(h.db),b=await seedAccount(h.db),g=await seedGame(h.db,{host_pays:0,max_players:4,share_price:100});
    const sa=(await h.login(a)).session,sb=(await h.login(b)).session;
    const response=await h.call('/checkout',{token:sa.token,body:booking(g,{guests:[{name:'Guest'}]})});assert.equal(response.status,200);
    const order=await response.json();assert.equal(order.amount,200);assert.equal(order.mode,'test');
    const input={orderId:order.id,transactionId:'TEST-TRANSACTION-1',amount:'200.00',currency:'EGP',mode:'test'};
    assert.equal((await h.call('/internal/payments/settle',{body:{...input,amount:1}})).status,409);
    const [settled,replayed]=await Promise.all([h.call('/internal/payments/settle',{body:input}),h.call('/internal/payments/settle',{body:input})]);
    assert.equal(settled.status,200);assert.equal(replayed.status,200);
    assert.equal((await h.db.prepare("SELECT count(*) n FROM friendly_game_participants WHERE pay_status='approved'").first()).n,2);
    assert.equal((await h.db.prepare("SELECT count(*) n FROM playza_runtime_outbox WHERE event_type='payment_received'").first()).n,1);
    const second=await (await h.call('/checkout',{token:sb.token,body:booking(g)})).json();
    const duplicate=await h.call('/internal/payments/settle',{body:{...input,orderId:second.id,amount:100}});assert.equal(duplicate.status,409);
    assert.equal((await h.db.prepare('SELECT status FROM kashier_orders WHERE id=?').bind(second.id).first()).status,'pending');
  }finally{h.db.close();}
});
test('late card capture goes to review after the hold was released and never reclaims another player seat',async()=>{
  const h=harness();try{
    const a=await seedAccount(h.db),b=await seedAccount(h.db),g=await seedGame(h.db,{host_pays:0,max_players:1});
    const sa=(await h.login(a)).session,sb=(await h.login(b)).session;
    const first=await (await h.call('/checkout',{token:sa.token,body:booking(g)})).json();
    await h.db.prepare("UPDATE kashier_orders SET expires_at='2000-01-01' WHERE id=?").bind(first.id).run();
    const second=await h.call('/checkout',{token:sb.token,body:booking(g)});assert.equal(second.status,200);
    const late=await h.call('/internal/payments/settle',{body:{orderId:first.id,transactionId:'TEST-LATE',amount:100,currency:'EGP',mode:'test'}});
    assert.equal(late.status,200);assert.equal((await late.json()).status,'review_required');
    const rows=(await h.db.prepare('SELECT member_id,pay_status FROM friendly_game_participants').all()).results;
    assert.equal(rows.length,1);assert.equal(rows[0].member_id,b.id);assert.equal(rows[0].pay_status,'unpaid');
  }finally{h.db.close();}
});
test('runtime checkout refuses live configuration and uses a separate test callback',()=>{
  assert.throws(()=>runtimePaymentConfig({PLAYZA_RUNTIME_KASHIER_MODE:'live',PLAYZA_RUNTIME_KASHIER_API_KEY:'test',PLAYZA_RUNTIME_KASHIER_MERCHANT_ID:'test'}));
  const config=runtimePaymentConfig({PLAYZA_RUNTIME_KASHIER_MODE:'test',PLAYZA_RUNTIME_KASHIER_API_KEY:'test',PLAYZA_RUNTIME_KASHIER_MERCHANT_ID:'test'});
  const url=new URL(runtimeCheckoutUrl({id:crypto.randomUUID(),amount:100,mode:'test',currency:'EGP',status:'pending'},'https://preview.example.test',config));
  assert.equal(url.searchParams.get('mode'),'test');assert.equal(new URL(url.searchParams.get('serverWebhook')).pathname,'/api/cloudflare/payments/webhook');
});
test('Cairo game start handles standard time, summer time and rejects nonexistent local times',()=>{
  assert.equal(new Date(cairoStart('2026-12-01','20:00:00')).toISOString(),'2026-12-01T18:00:00.000Z');
  assert.equal(new Date(cairoStart('2026-06-01','20:00')).toISOString(),'2026-06-01T17:00:00.000Z');
  assert.throws(()=>cairoStart('2026-04-24','00:30:00'));
});

test('concurrent checkout key reuse with different guests cannot return a mismatched existing order',async()=>{
  const h=harness();try{
    const a=await seedAccount(h.db),g=await seedGame(h.db,{host_pays:0,max_players:6}),session=(await h.login(a)).session;
    const input=booking(g);
    const results=await Promise.all([
      h.call('/checkout',{token:session.token,body:input}),
      h.call('/checkout',{token:session.token,body:{...input,guests:[{name:'Different group'}]}}),
    ]);
    assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
    assert.equal((await h.db.prepare('SELECT count(*) n FROM kashier_orders').first()).n,1);
  }finally{h.db.close();}
});
test('a password changed after verification cannot mint a session with the old proof',async()=>{
  const h=harness();try{
    const a=await seedAccount(h.db),old=a.encrypted_password;
    await h.db.prepare('UPDATE _playza_auth_users SET record_json=? WHERE id=?').bind(JSON.stringify({...a,encrypted_password:'changed'}),a.id).run();
    assert.equal((await h.call('/internal/auth/session',{body:{userId:a.id,verifiedHash:old}})).status,401);
    assert.equal((await h.db.prepare('SELECT count(*) n FROM playza_runtime_sessions').first()).n,0);
  }finally{h.db.close();}
});
test('unsupported academy/shop/subscription fulfillment is refused without changing payment state',async()=>{
  const h=harness();try{
    const a=await seedAccount(h.db),id=crypto.randomUUID();
    await h.db.prepare(`INSERT INTO kashier_orders(id,user_id,kind,request_key,amount,currency,mode,status) VALUES (?,?,'academy','rt:unsupported',100,'EGP','test','pending')`).bind(id,a.id).run();
    const response=await h.call('/internal/payments/settle',{body:{orderId:id,transactionId:'TEST-UNSUPPORTED',amount:100,currency:'EGP',mode:'test'}});
    assert.equal(response.status,501);
    const row=await h.db.prepare('SELECT status,transaction_id FROM kashier_orders WHERE id=?').bind(id).first();
    assert.equal(row.status,'pending');assert.equal(row.transaction_id,null);
  }finally{h.db.close();}
});
