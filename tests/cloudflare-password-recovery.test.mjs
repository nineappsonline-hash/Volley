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
  await assert.rejects(confirmPasswordReset(db,{tokenHash:'f'.repeat(64),passwordHash}),/RESET_EXPIRED/);
 }finally{db.close();}
});
