import test from 'node:test';
import assert from 'node:assert/strict';
import {TestD1,seedAccount} from './helpers/runtime-db.mjs';
import {issueSession} from '../cloudflare/runtime/auth.mjs';
import {requireSession} from '../cloudflare/runtime/security.mjs';
import {accountVenues} from '../cloudflare/runtime/account-venues.mjs';
async function session(db,overrides){
 const u=await seedAccount(db,overrides);const tok=await issueSession(db,{userId:u.id,verifiedHash:u.encrypted_password});
 return {user:u,session:await requireSession(db,tok.token)};
}
test('court catalog exposes only approved public venues and own pending courts',async()=>{
 const db=new TestD1();try{
  const owner=await session(db,{raw_app_meta_data:{role:'playground_owner'}}),other=await session(db);
  const privateAcademy=crypto.randomUUID(),pub=crypto.randomUUID();
  await db.prepare("INSERT INTO academies(id,is_public) VALUES (?,0)").bind(privateAcademy).run();
  const ownId=crypto.randomUUID(),otherId=crypto.randomUUID(),privateId=crypto.randomUUID(),sport=crypto.randomUUID();
  await db.prepare("INSERT INTO sports(id,name) VALUES(?,'Volleyball')").bind(sport).run();
  await db.prepare("INSERT INTO venues(id,name,owner_profile_id,approval_status,contact_phone,review_note) VALUES (?,'Own court',?,'pending','ownerphone','reason')").bind(ownId,owner.user.id).run();
  await db.prepare("INSERT INTO venues(id,name,owner_profile_id,approval_status,contact_phone) VALUES (?,'Other court',?,'pending','otherphone')").bind(otherId,other.user.id).run();
  await db.prepare("INSERT INTO venues(id,name,academy_id,approval_status,contact_phone) VALUES (?,'Private academy court',?,'approved','privatephone')").bind(privateId,privateAcademy).run();
  await db.prepare("INSERT INTO venues(id,name,approval_status,contact_phone) VALUES (?,'Public court','approved','publicphone')").bind(pub).run();
  await db.prepare("UPDATE venues SET sport_id=? WHERE id IN (?,?)").bind(sport,pub,ownId).run();
  const own=await accountVenues(db,owner.session),visitor=await accountVenues(db,other.session);
  assert.deepEqual(own.venues.map(x=>x.id).sort(),[ownId,pub].sort());
  assert.ok(own.venues.find(x=>x.id===ownId).review_note==='reason');
  assert.deepEqual(own.venues.find(x=>x.id===ownId).sport,{id:sport,name:'Volleyball'});
  assert.deepEqual(own.venues.find(x=>x.id===pub).sport,{id:sport,name:'Volleyball'});
  assert.ok(own.venues.find(x=>x.id===pub).contact_phone===undefined);
  assert.deepEqual(visitor.venues.map(x=>x.id).sort(),[otherId,pub].sort());
  assert.ok(!JSON.stringify(visitor).includes('ownerphone'));
  assert.ok(!JSON.stringify(visitor).includes('privatephone'));
 }finally{db.close();}
});
