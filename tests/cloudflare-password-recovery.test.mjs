import test from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import {createHash} from 'node:crypto';
import {TestD1,seedAccount} from './helpers/runtime-db.mjs';
import {requestPasswordReset,confirmPasswordReset} from '../cloudflare/runtime/password-recovery.mjs';
const sha=v=>createHash('sha256').update(v).digest('hex');
test('password recovery is single-use, expires and revokes old sessions',async()=>{
 const db=new TestD1();try{
  const account=await seedAccount(db),tokenHash=sha('high-entropy-test-token'),ipHash='a'.repeat(64);
  assert.deepEqual(await requestPasswordReset(db,{email:'unknown@example.com',ipHash,tokenHash:sha('unknown')}),{deliver:false});
  const second=sha("second-token");
  assert.equal((await requestPasswordReset(db,{email:account.email,ipHash,tokenHash:second})).deliver,true);
  const unverified=await seedAccount(db,{email_confirmed_at:null});
  assert.deepEqual(await requestPasswordReset(db,{email:unverified.email,ipHash,tokenHash:sha("unverified")}),{deliver:false});
  const req=await requestPasswordReset(db,{email:account.email,ipHash,tokenHash});
  assert.equal(req.deliver,true);assert.equal(req.recipient,account.email);
  await db.prepare("INSERT INTO playza_runtime_sessions(token_hash,user_id,created_at,last_seen_at) VALUES (?,?,?,?)")
   .bind('oldhash',account.id,'2026-01-01','2026-01-01').run();
  const passwordHash=bcrypt.hashSync('NewPassword123!',12);
  assert.deepEqual(await confirmPasswordReset(db,{tokenHash,passwordHash}),{ok:true});
  const user=JSON.parse((await db.prepare('SELECT record_json FROM _playza_auth_users WHERE id=?').bind(account.id).first()).record_json);
  assert.equal(await bcrypt.compare('NewPassword123!',user.encrypted_password),true);
  assert.ok((await db.prepare("SELECT revoked_at FROM playza_runtime_sessions WHERE token_hash='oldhash'").first()).revoked_at);
  await assert.rejects(confirmPasswordReset(db,{tokenHash,passwordHash}),/RESET_EXPIRED/);
  await assert.rejects(confirmPasswordReset(db,{tokenHash:second,passwordHash}),/RESET_EXPIRED/);
  await assert.rejects(confirmPasswordReset(db,{tokenHash:'f'.repeat(64),passwordHash}),/RESET_EXPIRED/);
 }finally{db.close();}
});

import {resetEmailConfig,resetEmailMessage} from '../src/lib/cloudflare/password-reset-email.mjs';
test('reset email uses only a Playza sender and canonical live or isolated host',()=>{
 const e={RESEND_API_KEY:'fixture',EMAIL_FROM:'Playza <no-reply@mail.playza.life>',NEXT_PUBLIC_SITE_URL:'https://playza.life'};
 assert.equal(resetEmailConfig(e).origin,'https://playza.life');
 for(const sender of ['onboarding@resend.dev','a@kammelha.online','Playza <a@playza.life','a@playza.life>'])assert.throws(()=>resetEmailConfig({...e,EMAIL_FROM:sender}),/EMAIL_NOT_CONFIGURED/);
 assert.throws(()=>resetEmailConfig({...e,NEXT_PUBLIC_SITE_URL:'https://other.invalid'}),/EMAIL_NOT_CONFIGURED/);
 assert.throws(()=>resetEmailConfig({...e,PLAYZA_QA_WEB:'true'}),/EMAIL_NOT_CONFIGURED/);
 const qa=resetEmailConfig({...e,PLAYZA_QA_WEB:'true',NEXT_PUBLIC_SITE_URL:'https://playza-native-qa-web.zaitandfilter.workers.dev'});
 const message=resetEmailMessage(qa.origin,'c'.repeat(64));assert.match(message.html,/استعادة كلمة السر/);assert.match(message.text,/20 minutes/);assert.ok(message.html.includes(qa.origin+'/cloudflare/reset-password?token='));
});
