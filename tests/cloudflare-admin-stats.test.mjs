import test from 'node:test';
import assert from 'node:assert/strict';
import {TestD1,seedAccount} from './helpers/runtime-db.mjs';
import {issueSession} from '../cloudflare/runtime/auth.mjs';
import {requireSession} from '../cloudflare/runtime/security.mjs';
import {adminStats} from '../cloudflare/runtime/admin-stats.mjs';
async function login(db,overrides={}){
 const a=await seedAccount(db,overrides),issued=await issueSession(db,{userId:a.id,verifiedHash:a.encrypted_password});
 return {account:a,session:await requireSession(db,issued.token)};
}
test('super admin stats refuse ordinary and metadata-forged admin claims',async()=>{
 const db=new TestD1();try{
  const member=await login(db),forged=await login(db,{raw_user_meta_data:{role:'super_admin'},raw_app_meta_data:{role:'super_admin'}});
  await assert.rejects(adminStats(db,member.session),/ADMIN_REQUIRED/);
  await assert.rejects(adminStats(db,forged.session),/ADMIN_REQUIRED/);
 }finally{db.close();}
});
test('approved platform admins read typed aggregate statistics only',async()=>{
 const db=new TestD1();try{
  const a=await login(db,{email:'mo.dowaik@gmail.com'});
  const result=(await adminStats(db,a.session)).stats;
  assert.equal(result.members.total,1);
  assert.equal(result.members.members,0);
  assert.equal(result.members.admins,0);
  assert.equal(result.games.total,0);
  assert.equal(result.academies.total,0);
  assert.equal(result.fees.payments_total,0);
  assert.deepEqual(result.fees.payments_by_month,[]);
  assert.ok(!JSON.stringify(result).includes(a.account.email));
 }finally{db.close();}
});
