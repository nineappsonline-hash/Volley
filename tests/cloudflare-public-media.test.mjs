import test from 'node:test';
import assert from 'node:assert/strict';
import {TestD1,TestR2,TEST_KEY,seedGame} from './helpers/runtime-db.mjs';
import {mediaReference,readPublicMedia} from '../cloudflare/runtime/public-media.mjs';
import worker from '../cloudflare/auth-preview-worker.mjs';

const project='jqysnlkykznwdonicwsm';
const url=(bucket,key)=>'https://'+project+'.supabase.co/storage/v1/object/public/'+bucket+'/'+key;
const png=Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a76sAAAAASUVORK5CYII=','base64'));
const call=(env,path,method='GET',body)=>worker.fetch(new Request('https://unit.invalid'+path,{method,headers:{'x-playza-service-key':TEST_KEY,...(body?{'content-type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})}),env);
const params=src=>Object.fromEntries(new URL(src,'https://playza.invalid').searchParams.entries());
async function ok(response){assert.equal(response.status,200);return response.json();}

test('public source project/bucket reference parser rejects arbitrary URLs, private buckets, traversal and secrets',()=>{
 assert.deepEqual(mediaReference(url('venue-photos','court/Photo%20one.png'),'venue-photos'),{project,bucket:'venue-photos',objectKey:'venue-photos/court/Photo one.png'});
 for(const raw of ['https://attacker.example/file.png',url('game-fee-receipts','secret.png'),url('venue-photos','../secret.png'),url('venue-photos','%2e%2e/secret.png'),url('venue-photos','x%2fy.png'),url('venue-photos','x%5cy.png'),url('venue-photos','photo.png')+'?token=secret','http://'+project+'.supabase.co/storage/v1/object/public/venue-photos/x.png'])assert.equal(mediaReference(raw,'venue-photos'),null);
});

test('public media is returned only for approved venues and public academies after exact source provenance match',async()=>{
 const db=new TestD1(),bucket=new TestR2(),env={PLAYZA_DB:db,PLAYZA_FILES:bucket,RUNTIME_SERVICE_KEY:TEST_KEY};try{
  const academy=crypto.randomUUID(),privateAcademy=crypto.randomUUID(),venue=crypto.randomUUID(),pending=crypto.randomUUID(),privateVenue=crypto.randomUUID();
  const cover=url('venue-photos','court/cover.png'),photo=url('venue-photos','court/photo.png'),logo=url('academy-media','logo.png');
  await db.prepare('INSERT INTO academies(id,name,is_public,logo_url) VALUES (?,?,1,?)').bind(academy,'Public',logo).run();
  await db.prepare('INSERT INTO academies(id,name,is_public,logo_url) VALUES (?,?,0,?)').bind(privateAcademy,'Private',logo).run();
  for(const [id,owner,status]of [[venue,academy,'approved'],[pending,academy,'pending'],[privateVenue,privateAcademy,'approved']]){
   await db.prepare('INSERT INTO venues(id,academy_id,name,approval_status,cover_url,photos) VALUES (?,?,?,?,?,?)').bind(id,owner,'Court',status,cover,JSON.stringify([photo,url('game-fee-receipts','secret.png')])).run();
  }
  const game=await seedGame(db,{playground_id:venue});
  let catalog=await ok(await call(env,'/catalog/venues'));assert.deepEqual(catalog.rows.map(v=>v.id),[venue]);assert.equal(catalog.rows[0].cover_url,null);assert.deepEqual(catalog.rows[0].photos,[]);
  // A same-key copy from the wrong source project must not be substituted.
  await bucket.put('venue-photos/court/cover.png',png,{customMetadata:{'source-project':'hunnsvaodzptrvvdnrva'}});
  await bucket.put('venue-photos/court/photo.png',png,{customMetadata:{'source-project':project}});
  await bucket.put('academy-media/logo.png',png,{customMetadata:{'source-project':project}});
  catalog=await ok(await call(env,'/catalog/venues'));assert.equal(catalog.rows[0].cover_url,null);assert.equal(catalog.rows[0].photos.length,1);
  const mediaUrl=catalog.rows[0].photos[0];assert.ok(mediaUrl.startsWith('/api/cloudflare/public-media?'));assert.ok(!mediaUrl.includes('supabase'));assert.ok(!mediaUrl.includes('court/photo'));
  const image=await call(env,'/public/media','POST',params(mediaUrl));assert.equal(image.status,200);assert.equal(image.headers.get('content-type'),'image/png');assert.deepEqual(new Uint8Array(await image.arrayBuffer()),png);
  for(const id of [pending,privateVenue])assert.equal((await call(env,'/public/media','POST',{entity:'venue',id,slot:'photo',index:0})).status,404);
  assert.equal((await call(env,'/public/media','POST',{entity:'venue',id:venue,slot:'photo',index:1})).status,404);
  assert.equal((await call(env,'/public/media','POST',{entity:'venue',id:venue,slot:'cover'})).status,404);
  const academies=await ok(await call(env,'/catalog/academies'));assert.equal(academies.rows.length,1);assert.equal(academies.rows[0].id,academy);assert.equal((await call(env,'/public/media','POST',params(academies.rows[0].logo_url))).status,200);
  assert.equal((await call(env,'/public/media','POST',{entity:'academy',id:privateAcademy,slot:'logo'})).status,404);
  const detail=await ok(await call(env,'/public/games','POST',{action:'detail',gameId:game.id}));assert.deepEqual(detail.game.playground.photos,[mediaUrl]);assert.equal(detail.game.playground.cover_url,null);
  await db.prepare("UPDATE venues SET approval_status='pending' WHERE id=?").bind(venue).run();
  assert.equal((await call(env,'/public/media','POST',params(mediaUrl))).status,404);
  const hidden=await ok(await call(env,'/public/games','POST',{action:'detail',gameId:game.id}));assert.deepEqual(hidden.game.playground.photos,[]);
 }finally{db.close();}
});
