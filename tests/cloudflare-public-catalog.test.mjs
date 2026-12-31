import test from 'node:test';
import assert from 'node:assert/strict';
import {TestD1} from './helpers/runtime-db.mjs';
import {publicCatalog} from '../cloudflare/runtime/public-catalog.mjs';

test('public academy catalog hides tokens and unpublished academies',async()=>{
 const db=new TestD1();try{
  const published=crypto.randomUUID(),privateId=crypto.randomUUID();
  await db.prepare("INSERT INTO academies(id,name,is_public,invite_code,calendar_token) VALUES (?,'Public Academy',1,'secret-invite','secret-calendar')").bind(published).run();
  await db.prepare("INSERT INTO academies(id,name,is_public,invite_code) VALUES (?,'Private Academy',0,'hidden')").bind(privateId).run();
  const result=await publicCatalog(db,'academies');
  assert.deepEqual(result.rows.map(x=>x.id),[published]);
  assert.ok(!JSON.stringify(result).includes('secret'));
  assert.ok(!JSON.stringify(result).includes(privateId));
 }finally{db.close();}
});
test('public venues exclude pending, private-academy owners and contact information',async()=>{
 const db=new TestD1();try{
  const a=crypto.randomUUID(),priv=crypto.randomUUID();
  await db.prepare("INSERT INTO academies(id,is_public) VALUES (?,1)").bind(a).run();
  await db.prepare("INSERT INTO academies(id,is_public) VALUES (?,0)").bind(priv).run();
  for(const [id,academy,status] of [[crypto.randomUUID(),a,'approved'],[crypto.randomUUID(),a,'pending'],[crypto.randomUUID(),priv,'approved']])
   await db.prepare("INSERT INTO venues(id,academy_id,name,approval_status,contact_phone,photos) VALUES (?,?,'Court',?,'01000123456','[\"photo.webp\"]')").bind(id,academy,status).run();
  const result=await publicCatalog(db,'venues');
  assert.equal(result.rows.length,1);
  assert.deepEqual(result.rows[0].photos,[],'Unverified legacy references must fall back instead of pointing to missing media');
  assert.ok(!JSON.stringify(result).includes('01000123456'));
  assert.equal(await publicCatalog(db,'private'),null);
 }finally{db.close();}
});
