import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../cloudflare/auth-preview-worker.mjs';
import {TestD1,TEST_KEY,seedAccount} from './helpers/runtime-db.mjs';

async function signed(db,account) {
 const response=await worker.fetch(new Request('https://qa.example/internal/auth/session',{method:'POST',headers:{'x-playza-service-key':TEST_KEY,'content-type':'application/json'},body:JSON.stringify({userId:account.id,verifiedHash:account.encrypted_password})}),{PLAYZA_DB:db,RUNTIME_SERVICE_KEY:TEST_KEY});
 assert.equal(response.status,200);return (await response.json()).token;
}
async function history(db,token) {
 return worker.fetch(new Request('https://qa.example/account/history',{headers:{'x-playza-service-key':TEST_KEY,...(token?{'x-playza-session':token}:{})}}),{PLAYZA_DB:db,RUNTIME_SERVICE_KEY:TEST_KEY});
}
test('member history reads only own payments, attendance and bookings',async()=>{
 const db=new TestD1();try{
  const a=await seedAccount(db),b=await seedAccount(db),academy=crypto.randomUUID(),other=crypto.randomUUID();
  await db.prepare('UPDATE profiles SET academy_id=? WHERE id=?').bind(academy,a.id).run();
  await db.prepare('UPDATE profiles SET academy_id=? WHERE id=?').bind(other,b.id).run();
  for(const [user,academyId] of [[a,academy],[b,other]]) {
   const sessionId=crypto.randomUUID();
   await db.prepare("INSERT INTO training_sessions(id,academy_id,date,time,status) VALUES (?,?,?,'20:00','open')").bind(sessionId,academyId,'2099-01-01').run();
   await db.prepare('INSERT INTO payments(id,member_id,amount,payment_date,subscription_sessions,academy_id) VALUES (?,?,150,?,8,?)').bind(crypto.randomUUID(),user.id,'2026-01-01',academyId).run();
   await db.prepare('INSERT INTO attendance(id,session_id,member_id,is_present) VALUES (?,?,?,1)').bind(crypto.randomUUID(),sessionId,user.id).run();
   await db.prepare("INSERT INTO session_bookings(id,session_id,member_id,academy_id,status) VALUES (?,?,?,?,'approved')").bind(crypto.randomUUID(),sessionId,user.id,academyId).run();
  }
  assert.equal((await history(db)).status,401);
  const token=await signed(db,a),response=await history(db,token);assert.equal(response.status,200);
  const data=await response.json();for(const key of ['payments','attendance','bookings','upcomingSessions'])assert.equal(data[key].length,1,key);
  assert.equal(data.payments[0].member_id,a.id);assert.equal(data.bookings[0].member_id,a.id);
  assert.equal(data.upcomingSessions[0].academy_id,academy);assert.ok(!JSON.stringify(data).includes(b.id));
  await db.prepare('UPDATE playza_runtime_sessions SET revoked_at=? WHERE user_id=?').bind('2026-11-30',a.id).run();
  assert.equal((await history(db,token)).status,401);
 }finally{db.close();}
});
