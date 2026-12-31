import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {TestD1,seedAccount} from './helpers/runtime-db.mjs';
import {nativeEmailReady,deliverNativeEmail,reserveNativeEmailAttempt,sendNativePasswordReset} from '../cloudflare/runtime/native-email.mjs';
import {dispatchTransactionEmails} from '../cloudflare/runtime/transaction-email.mjs';
function migrate(db,file){db.sqlite.exec(readFileSync(new URL('../cloudflare/migrations/'+file,import.meta.url),'utf8'));}
const base={PLAYZA_EMAIL_PROVIDER:'cloudflare',PLAYZA_EMAIL_ORIGIN:'https://playza-native-qa-web.zaitandfilter.workers.dev'};
test('Cloudflare reset is restricted, generic, retains only token hashes, and delivers branded messages',async()=>{
 const db=new TestD1();try{
  const account=await seedAccount(db);migrate(db,'0033_native_email_attempt_budget.sql');
  const calls=[],env={...base,PLAYZA_EMAIL_QA_RECIPIENT:account.email,PLAYZA_RESET_EMAIL_ENABLED:'true',PLAYZA_EMAIL:{send:async message=>{calls.push(message);return {messageId:'fixture'};}}};
  assert.equal(nativeEmailReady({...env,PLAYZA_EMAIL_QA_RECIPIENT:''}),false);
  assert.equal(nativeEmailReady({...env,PLAYZA_EMAIL_ORIGIN:'https://evil.example.test'}),false);
  assert.equal(nativeEmailReady({...env,PLAYZA_EMAIL_ORIGIN:'https://playza.life'}),false);
  assert.deepEqual(await sendNativePasswordReset(db,env,{email:'other@example.test',ipHash:'a'.repeat(64)}),{ok:true});assert.equal(calls.length,0);
  await assert.rejects(sendNativePasswordReset(db,{...env,PLAYZA_RESET_EMAIL_ENABLED:'false'},{email:account.email,ipHash:'a'.repeat(64)}),/EMAIL_NOT_CONFIGURED/);
  assert.deepEqual(await sendNativePasswordReset(db,env,{email:account.email,ipHash:'a'.repeat(64)}),{ok:true});
  assert.equal(calls.length,1);assert.deepEqual(calls[0].from,{email:'no-reply@notify.playza.life',name:'Playza'});assert.equal(calls[0].to,account.email);
  assert.match(calls[0].text,/20 minutes/);assert.ok(calls[0].text.includes(base.PLAYZA_EMAIL_ORIGIN+'/cloudflare/reset-password?token='));
  assert.equal((await db.prepare('SELECT count(*) n FROM playza_runtime_password_resets').first()).n,1);
  assert.equal((await db.prepare('SELECT count(*) n FROM playza_native_email_attempts').first()).n,1);
  assert.equal(await deliverNativeEmail({...env,PLAYZA_EMAIL:{send:async()=>{throw Error('unknown');}}},account.email,{text:'fixture',html:'fixture',subject:'fixture'}),'uncertain');
 }finally{db.close();}
});
test('Cloudflare send claims are bounded; uncertain and interrupted deliveries are never automatically resent',async()=>{
 const db=new TestD1();try{
  const account=await seedAccount(db);
  for(const f of ['0012_native_organizer_rent.sql','0014_native_training.sql','0015_native_training_ledger.sql','0016_native_training_media.sql','0017_native_shop.sql','0018_native_owner_rentals.sql','0023_native_academy_finance.sql','0031_native_transaction_emails.sql','0033_native_email_attempt_budget.sql'])migrate(db,f);
  const now=Date.now(),ts=new Date(now).toISOString(),oldTs=new Date(now-6*60000).toISOString();
  const env={...base,PLAYZA_EMAIL_QA_RECIPIENT:account.email,PLAYZA_TRANSACTION_EMAIL_ENABLED:'true',PLAYZA_EMAIL_ENABLED_AT:new Date(now-600000).toISOString(),PLAYZA_EMAIL:{send:async()=>{throw Error('ambiguous synthetic failure');}}};
  for(const [id,status,attempted] of [['test-1','pending',null],['test-stale','sending',oldTs]])await db.prepare("INSERT INTO playza_native_email_events(id,recipient_id,kind,created_at,status,attempted_at) VALUES (?,?,'welcome',?,?,?)").bind(id,account.id,ts,status,attempted).run();
  await dispatchTransactionEmails(db,env,now);
  assert.equal((await db.prepare("SELECT count(*) n FROM playza_native_email_events WHERE status='uncertain'").first()).n,2);
  let calls=0;
  await dispatchTransactionEmails(db,{...env,PLAYZA_EMAIL:{send:async()=>{calls++;return {messageId:'fixture'};}}},now+7*60000);
  assert.equal(calls,0);
  assert.equal(await reserveNativeEmailAttempt(db,'repeat',now),true);assert.equal(await reserveNativeEmailAttempt(db,'repeat',now),false);
  for(let i=0;i<98;i++)assert.equal(await reserveNativeEmailAttempt(db,'budget:'+i,now),true);
  assert.equal(await reserveNativeEmailAttempt(db,'cap',now),false);
 }finally{db.close();}
});
