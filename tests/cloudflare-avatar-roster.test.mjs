import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../cloudflare/auth-preview-worker.mjs';
import {TestD1,TestR2,TEST_KEY,seedAccount,seedGame} from './helpers/runtime-db.mjs';
import {issueSession} from '../cloudflare/runtime/auth.mjs';

async function fixture(){
 const db=new TestD1(),bucket=new TestR2(),a=await seedAccount(db),b=await seedAccount(db);
 const loginA=await issueSession(db,{userId:a.id,verifiedHash:a.encrypted_password}),loginB=await issueSession(db,{userId:b.id,verifiedHash:b.encrypted_password});
 const env={PLAYZA_DB:db,PLAYZA_FILES:bucket,RUNTIME_SERVICE_KEY:TEST_KEY};
 return {db,bucket,a,b,loginA,loginB,env};
}
function call(env,path,method='GET',body,token,serviceKey=TEST_KEY){
 const binary=body instanceof Uint8Array;
 return worker.fetch(new Request('https://unit.invalid'+path,{method,headers:{'x-playza-service-key':serviceKey,...(token?{'x-playza-session':token}:{}),...(body?{'content-type':binary?'image/png':'application/json'}:{})},...(body?{body:binary?body:JSON.stringify(body)}:{})}),env);
}
async function add(db,game,account,status='approved',waitlist=0){
 const id=crypto.randomUUID();
 await db.prepare('INSERT INTO friendly_game_participants(id,game_id,member_id,role,player_name,pay_status,is_waitlisted) VALUES (?,?,?,?,?,?,?)').bind(id,game.id,account?.id??null,'player',account?'Player':'Guest',status,waitlist).run();
 return id;
}
const png=Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a76sAAAAASUVORK5CYII=','base64'));
const signedParams=url=>Object.fromEntries(new URL(url,'https://playza.invalid').searchParams.entries());
async function jsonOk(response,status=200){assert.equal(response.status,status);return response.json();}

test('own avatar uploads to private R2 and atomic D1 profile pointer; no other account or guessed key can read it',async()=>{
 const {db,bucket,a,b,loginA,loginB,env}=await fixture();try{
  assert.equal((await call(env,'/account/avatar','PUT',png)).status,401);
  assert.equal((await call(env,'/account/avatar','PUT',png,loginA.token,'bad')).status,404);
  assert.equal((await call(env,'/account/avatar','PUT',Uint8Array.of(1,2,3),loginA.token)).status,415);
  const result=await jsonOk(await call(env,'/account/avatar','PUT',png,loginA.token),201);
  assert.ok(result.avatar_url.startsWith(a.id+'/'));
  assert.equal((await db.prepare('SELECT avatar_url FROM profiles WHERE id=?').bind(a.id).first()).avatar_url,result.avatar_url);
  assert.equal((await db.prepare('SELECT avatar_url FROM profiles WHERE id=?').bind(b.id).first()).avatar_url,null);
  const object=bucket.objects.get('avatars/'+result.avatar_url);assert.ok(object);assert.deepEqual(object.bytes,png);assert.equal(object.metadata.customMetadata.ownerId,a.id);
  assert.equal((await call(env,'/account/avatar-read','POST',{path:result.avatar_url},loginB.token)).status,404);
  assert.equal((await call(env,'/account/avatar-read','POST',{path:'avatars/../../receipts/private'},loginA.token)).status,404);
  let image=await call(env,'/account/avatar-read','POST',{path:result.avatar_url},loginA.token);assert.equal(image.status,200);assert.equal(image.headers.get('cache-control'),'private, no-store');assert.deepEqual(new Uint8Array(await image.arrayBuffer()),png);
  await jsonOk(await call(env,'/account/profile','PATCH',{avatar_url:null,avatar_id:'char-03',avatar_is_custom:true},loginA.token));
  assert.equal((await call(env,'/account/avatar-read','POST',{path:result.avatar_url},loginA.token)).status,404);
  const response=await call(env,'/account/profile','PATCH',{avatar_url:result.avatar_url},loginB.token);assert.equal(response.status,409);
  await db.prepare('UPDATE playza_runtime_sessions SET revoked_at=? WHERE user_id=?').bind(new Date().toISOString(),a.id).run();
  assert.equal((await call(env,'/account/avatar','PUT',png,loginA.token)).status,401);
 }finally{db.close();}
});

test('native shared and public rosters expose only confirmed names and current opaque avatar image; guests/images scoped',async()=>{
 const {db,bucket,a,b,loginA,loginB,env}=await fixture();try{
  const game=await seedGame(db,{max_players:8}),privateGame=await seedGame(db,{max_players:8,is_public:0,invite_code:'PRIVATE7'}),unpublished=await seedGame(db,{creation_payment_approved:0,invite_code:'UNPUBLISHED'});
  const participant=await add(db,game,a),guest=await add(db,game,null),pending=await add(db,game,b,'pending');
  await add(db,privateGame,a);
  const saved=await jsonOk(await call(env,'/account/avatar','PUT',png,loginA.token),201);
  const publicRoster=await jsonOk(await call(env,'/public/games','POST',{action:'roster',gameId:game.id}));
  assert.equal(publicRoster.participants.length,2);assert.ok(!publicRoster.participants.some(p=>p.id===pending));
  const player=publicRoster.participants.find(p=>p.id===participant),guestRow=publicRoster.participants.find(p=>p.id===guest);
  assert.ok(player.avatar_url.startsWith('/api/cloudflare/roster-avatar?'));assert.ok(!JSON.stringify(publicRoster).includes(a.id));assert.ok(!JSON.stringify(publicRoster).includes(saved.avatar_url));
  assert.equal(guestRow.avatar_url,null);assert.equal(guestRow.is_guest,true);assert.equal('member_id'in player,false);
  const image=await call(env,'/public/roster-avatar','POST',signedParams(player.avatar_url));assert.equal(image.status,200);assert.deepEqual(new Uint8Array(await image.arrayBuffer()),png);
  const forged=signedParams(player.avatar_url);forged.sig='0'.repeat(64);assert.equal((await call(env,'/public/roster-avatar','POST',forged)).status,404);
  const detail=await jsonOk(await call(env,'/public/games','POST',{action:'detail',gameId:game.id}));assert.equal(detail.game.joined,2);assert.equal(detail.game.id,game.id);
  assert.deepEqual((await jsonOk(await call(env,'/public/games','POST',{action:'roster',gameId:privateGame.id}))).participants,[]);
  assert.equal((await jsonOk(await call(env,'/public/games','POST',{action:'detail',gameId:unpublished.id}))).game,null);
  assert.equal((await jsonOk(await call(env,'/public/games','POST',{action:'invite',code:'UNPUBLISHED'}))).game,null);
  assert.equal((await call(env,'/account/roster','POST',{gameId:privateGame.id},loginB.token)).status,404);
  const privateInvite=await jsonOk(await call(env,'/public/games','POST',{action:'invite',code:'private7'}));assert.equal(privateInvite.game.id,privateGame.id);assert.ok(privateInvite.game.participants[0].avatar_url);assert.ok(!JSON.stringify(privateInvite).includes(a.id));assert.ok(!JSON.stringify(privateInvite).includes('PRIVATE7'));
  const signedIn=await jsonOk(await call(env,'/account/roster','POST',{gameId:privateGame.id},loginA.token));assert.equal(signedIn.participants.length,1);
  const accountGames=await jsonOk(await call(env,'/account/games','GET',undefined,loginB.token));const shown=accountGames.games.find(g=>g.id===game.id);assert.equal(shown.confirmed_roster.length,2);assert.equal(shown.participants.every(p=>p.member_id===b.id),true);
  // Existing signed links stop working on a preset change. No re-booking.
  await jsonOk(await call(env,'/account/profile','PATCH',{avatar_url:null,avatar_id:'char-12',avatar_is_custom:true},loginA.token));
  assert.equal((await call(env,'/public/roster-avatar','POST',signedParams(player.avatar_url))).status,404);
  const fresh=await jsonOk(await call(env,'/public/games','POST',{action:'roster',gameId:game.id}));
  assert.equal(fresh.participants.find(p=>p.id===participant).avatar_id,'char-12');
  assert.equal(fresh.participants.find(p=>p.id===participant).avatar_url,null);
  assert.equal((await db.prepare('SELECT count(*) n FROM friendly_game_participants WHERE game_id=?').bind(game.id).first()).n,3);
 }finally{db.close();}
});

test('native game discovery lists published active sports only and never emits invite codes or private records',async()=>{
 const {db,env}=await fixture();try{
  const future=await seedGame(db),privateGame=await seedGame(db,{is_public:0}),football=await seedGame(db,{sport:'football'}),past=await seedGame(db,{game_date:'2000-01-01',status:'completed'}),unpublished=await seedGame(db,{creation_payment_approved:0});
  const listing=await jsonOk(await call(env,'/public/games','POST',{action:'list'}));
  assert.deepEqual(listing.games.map(g=>g.id),[future.id]);assert.ok(!JSON.stringify(listing).includes('PRIVATE42'));
  const historic=await jsonOk(await call(env,'/public/games','POST',{action:'recent',sport:'Volleyball'}));assert.deepEqual(historic.games.map(g=>g.id),[past.id]);
  const ids=await jsonOk(await call(env,'/public/games','POST',{action:'ids'}));assert.deepEqual(new Set(ids.ids),new Set([future.id,past.id]));assert.ok(!ids.ids.includes(privateGame.id));assert.ok(!ids.ids.includes(football.id));assert.ok(!ids.ids.includes(unpublished.id));
 }finally{db.close();}
});


test('deferred archived avatar bytes fail closed with preset fallback; copied owner-scoped object works',async()=>{
 const {db,bucket,a,loginA,env}=await fixture();try{
  const game=await seedGame(db,{max_players:8});
  const participant=await add(db,game,a),path=a.id+'/archived-photo.png';
  await db.prepare('UPDATE profiles SET avatar_url=?,avatar_id=? WHERE id=?').bind(path,'char-07',a.id).run();
  const before=await jsonOk(await call(env,'/public/games','POST',{action:'roster',gameId:game.id}));
  const row=before.participants.find(p=>p.id===participant);
  assert.equal(row.avatar_id,'char-07');
  assert.equal((await call(env,'/public/roster-avatar','POST',signedParams(row.avatar_url))).status,404);
  assert.equal((await call(env,'/account/avatar-read','POST',{path},loginA.token)).status,404);
  // Existing storage transfer layout and metadata, not a new production write.
  await bucket.put('avatars/'+path,png,{httpMetadata:{contentType:'application/octet-stream'},customMetadata:{'source-sha256':'test'}});
  const copied=await call(env,'/public/roster-avatar','POST',signedParams(row.avatar_url));assert.equal(copied.status,200);assert.equal(copied.headers.get('content-type'),'image/png');
  assert.deepEqual(new Uint8Array(await copied.arrayBuffer()),png);
  const own=await call(env,'/account/avatar-read','POST',{path},loginA.token);assert.equal(own.status,200);
 }finally{db.close();}
});
