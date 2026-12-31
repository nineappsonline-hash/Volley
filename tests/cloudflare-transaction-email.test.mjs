import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';
import {TestD1,seedAccount} from './helpers/runtime-db.mjs';import {dispatchTransactionEmails,transactionEmail} from '../cloudflare/runtime/transaction-email.mjs';
const id=()=>crypto.randomUUID();
test('only verified new events are queued and delivery is gated, scoped, escaped and replay safe',async()=>{
 const db=new TestD1();try{
 const verified=await seedAccount(db),unverified=await seedAccount(db,{email_confirmed_at:null});
 for(const f of ['0012_native_organizer_rent.sql','0014_native_training.sql','0015_native_training_ledger.sql','0016_native_training_media.sql','0017_native_shop.sql','0018_native_owner_rentals.sql','0023_native_academy_finance.sql','0031_native_transaction_emails.sql'])db.sqlite.exec(readFileSync(new URL('../cloudflare/migrations/'+f,import.meta.url),'utf8'));
 const now=Date.now()+1000,ts=new Date(now).toISOString(),old=new Date(now-25*3600000).toISOString();
 const auth=await db.prepare('SELECT record_json FROM _playza_auth_users WHERE id=?').bind(verified.id).first();const newId=id(),record={...JSON.parse(auth.record_json),id:newId,email:'new@example.test'};
 await db.prepare('INSERT INTO _playza_auth_users(id,record_json) VALUES(?,?)').bind(newId,JSON.stringify(record)).run();
 await db.prepare('INSERT INTO profiles(id,email,name,created_at) VALUES(?,?,?,?)').bind(newId,record.email,'<QA>',ts).run();
 const booking=id();await db.prepare("INSERT INTO playza_native_training_payments(booking_id,user_id,receipt_key,receipt_sha256,method,amount_piastres,status,created_at) VALUES(?,?,?,?,'instapay',5000,'pending',?)").bind(booking,verified.id,'synthetic-receipt','a'.repeat(64),ts).run();
 assert.equal((await db.prepare("SELECT count(*) n FROM playza_native_email_events WHERE kind='receipt'").first()).n,0);
 await db.prepare("UPDATE playza_native_training_payments SET status='approved',reviewed_at=?,reviewer_id=?,payment_reference='QA-VERIFY' WHERE booking_id=?").bind(ts,newId,booking).run();
 for(const [user,t] of [[unverified,ts],[verified,old]])await db.prepare("INSERT INTO payments(id,member_id,amount,method,created_at) VALUES(?,?,50,'cash',?)").bind(id(),user.id,t).run();
 const calls=[],fake=async(url,init)=>{calls.push({url,init});return Response.json({id:'qa'})};
 const env={PLAYZA_TRANSACTION_EMAIL_ENABLED:'true',PLAYZA_EMAIL_ENABLED_AT:new Date(now-60000).toISOString(),RESEND_API_KEY:'qa-not-real',EMAIL_FROM:'Playza <qa@mail.playza.life>'};
 assert.equal((await dispatchTransactionEmails(db,{...env,EMAIL_FROM:'bad@example.test'},now,fake)).disabled,true);
 assert.equal(calls.length,0);
 const r=await dispatchTransactionEmails(db,env,now,fake);assert.equal(r.sent,2);assert.equal(r.skipped,1);assert.equal(calls.length,2);
 for(const c of calls){assert.equal(c.url,'https://api.resend.com/emails');assert.match(c.init.headers['idempotency-key'],/^playza-native\//);}
 const welcome=JSON.parse(calls.find(c=>JSON.parse(c.init.body).to==='new@example.test').init.body);assert.ok(welcome.html.includes('&lt;QA&gt;'));assert.ok(!welcome.html.includes('<QA>'));
 assert.ok(calls.some(c=>JSON.parse(c.init.body).subject.includes('payment confirmed')));
 assert.equal((await dispatchTransactionEmails(db,env,now,fake)).sent,0);assert.equal(calls.length,2);
 assert.match(transactionEmail({kind:'wallet',amount_piastres:5000,item:'Game',method:'wallet'},{name:'QA'}).text,/No new external payment/);
 }finally{db.close()}
});
