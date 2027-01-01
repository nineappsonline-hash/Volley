import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../cloudflare/auth-preview-worker.mjs';
import {issueSession} from '../cloudflare/runtime/auth.mjs';
import {TestD1,TEST_KEY,seedAccount} from './helpers/runtime-db.mjs';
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

test('create-game picker gets nested sport names from actual venue endpoint, with quote and no unauthorized venue exposure',async()=>{
 const db=new TestD1();try{
  const v=crypto.randomUUID(),b=crypto.randomUUID(),legacy=crypto.randomUUID(),pending=crypto.randomUUID(),privateVenue=crypto.randomUUID(),privateAcademy=crypto.randomUUID(),volley=crypto.randomUUID(),basket=crypto.randomUUID();
  await db.prepare("INSERT INTO academies(id,is_public) VALUES(?,0)").bind(privateAcademy).run();
  await db.batch([db.prepare("INSERT INTO sports(id,name) VALUES(?,'Volleyball')").bind(volley),db.prepare("INSERT INTO sports(id,name) VALUES(?,'Basketball')").bind(basket)]);
  for(const [id,sport,a,status] of [[v,volley,null,'approved'],[b,basket,null,'approved'],[legacy,null,null,'approved'],[pending,volley,null,'pending'],[privateVenue,volley,privateAcademy,'approved']])await db.prepare("INSERT INTO venues(id,name,sport_id,academy_id,approval_status,rental_cost,contact_phone,photos) VALUES(?,'Court',?,?,?,400,'privatephone','[]')").bind(id,sport,a,status).run();
  const env={PLAYZA_DB:db,RUNTIME_SERVICE_KEY:TEST_KEY,PLAYZA_NATIVE_MATCH_ENABLED:'true',PLAYZA_WALLET_PREVIEW_ENABLED:'true'},headers={'x-playza-service-key':TEST_KEY};
  const response=await worker.fetch(new Request('https://fixture.invalid/catalog/venues',{headers}),env);assert.equal(response.status,200);
  const {rows}=await response.json();assert.equal(rows.length,3);
  assert.deepEqual(rows.find(x=>x.id===v).sport,{id:volley,name:'Volleyball'});
  assert.deepEqual(rows.find(x=>x.id===b).sport,{id:basket,name:'Basketball'});
  assert.equal(rows.find(x=>x.id===legacy).sport,null);
  assert.ok(!JSON.stringify(rows).includes('privatephone'));
  assert.ok(!JSON.stringify(rows).includes(pending));assert.ok(!JSON.stringify(rows).includes(privateVenue));
  // This matches the exact predicate used by the rendered PlaygroundPicker.
  const bySport=rows.filter(p=>(p.sport?.name??'').trim().toLowerCase()==='volleyball');assert.deepEqual(bySport.map(x=>x.id),[v]);
  const account=await seedAccount(db),session=await issueSession(db,{userId:account.id,verifiedHash:account.encrypted_password});
  const quote=await worker.fetch(new Request('https://fixture.invalid/account/match-quote',{method:'POST',headers:{...headers,'x-playza-session':session.token,'content-type':'application/json'},body:JSON.stringify({venueId:bySport[0].id,hours:2})}),env);
  assert.equal(quote.status,200,await quote.clone().text());assert.deepEqual(await quote.json(),{per_player:100,full_court:1000,minimum_players:10,hours:2});
  assert.equal((await db.prepare('SELECT count(*) n FROM friendly_games').first()).n,0);
 }finally{db.close();}
});
