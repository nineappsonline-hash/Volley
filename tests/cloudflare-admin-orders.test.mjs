import test from 'node:test';
import assert from 'node:assert/strict';
import {TestD1,seedAccount} from './helpers/runtime-db.mjs';
import {issueSession} from '../cloudflare/runtime/auth.mjs';
import {requireSession} from '../cloudflare/runtime/security.mjs';
import {adminOrders} from '../cloudflare/runtime/admin-orders.mjs';
async function login(db,overrides={}){
 const account=await seedAccount(db,overrides),issued=await issueSession(db,{userId:account.id,verifiedHash:account.encrypted_password});
 return await requireSession(db,issued.token);
}
test('Kashier history is only visible to verified super admins',async()=>{
 const db=new TestD1();try{
  const member=await login(db),superAdmin=await login(db,{email:'mo.dowaik@gmail.com'});
  await db.prepare("INSERT INTO kashier_orders(id,kind,target_id,user_id,status,details,amount,currency,mode,created_at) VALUES (?,'share',?,?,'pending',?,100,'EGP','test',?)")
    .bind(crypto.randomUUID(),crypto.randomUUID(),member.account.id,JSON.stringify({admin_review:'awaiting'}),'2026-01-01').run();
  await assert.rejects(adminOrders(db,member),/ADMIN_REQUIRED/);
  const result=await adminOrders(db,superAdmin);assert.equal(result.orders.length,1);
  assert.equal(result.orders[0].amount,100);
  assert.deepEqual(result.orders[0].details,{admin_review:'awaiting'});
 }finally{db.close();}
});
