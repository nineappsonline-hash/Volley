import test from 'node:test';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import worker from '../cloudflare/auth-preview-worker.mjs';
import {TestD1,TestR2,TEST_KEY,seedAccount,seedGame} from './helpers/runtime-db.mjs';
import {issueSession} from '../cloudflare/runtime/auth.mjs';
const png=Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a76sAAAAASUVORK5CYII=','base64'));
test('game chat scope, replay, organizer pin, block and private photo on D1/R2',async()=>{
 const db=new TestD1(),bucket=new TestR2(),env={PLAYZA_DB:db,PLAYZA_FILES:bucket,RUNTIME_SERVICE_KEY:TEST_KEY,PLAYZA_NATIVE_MATCH_ENABLED:'true'};
 try{
  db.sqlite.exec(readFileSync(new URL("../cloudflare/migrations/0013_native_chat.sql",import.meta.url),"utf8"));
  const [a,b,c]=await Promise.all([seedAccount(db),seedAccount(db),seedAccount(db)]);
  const [aa,bb,cc]=await Promise.all([a,b,c].map(x=>issueSession(db,{userId:x.id,verifiedHash:x.encrypted_password})));
  const game=await seedGame(db,{creator_id:a.id,is_public:0}),gameId=game.id;
  const add=async(user,status)=>db.prepare('INSERT INTO friendly_game_participants(id,game_id,member_id,role,player_name,pay_status,is_waitlisted) VALUES (?,?,?,?,?,?,?)').bind(crypto.randomUUID(),gameId,user.id,'player','Fixture',status,0).run();
  await add(b,'approved');await add(c,'pending');
  const call=(token,body,method='POST')=>worker.fetch(new Request('https://test.invalid/account/game-chat',{method,headers:{'x-playza-service-key':TEST_KEY,...(token?{'x-playza-session':token}:{}),...(body instanceof FormData?{}:{'content-type':'application/json'})},body:body instanceof FormData?body:JSON.stringify(body)}),env);
  const list={action:'list',gameId,limit:120},id=crypto.randomUUID(),text={action:'send',id,gameId,body:'Fixture first'};
  assert.equal((await call(null,list)).status,401);assert.equal((await call(cc.token,list)).status,404);
  assert.equal((await call(cc.token,text)).status,404);
  assert.equal((await call(bb.token,text)).status,200);assert.equal((await call(bb.token,text)).status,200);
  assert.equal((await call(bb.token,{...text,body:'changed'})).status,409);
  assert.equal((await call(aa.token,{...text,body:'impersonation'})).status,409);
  assert.equal((await call(bb.token,{action:'pin',gameId,id,pinned:true})).status,404);
  assert.equal((await call(aa.token,{action:'pin',gameId,id,pinned:true})).status,200);
  const rows=(await (await call(aa.token,list)).json()).rows;assert.equal(rows.length,1);assert.equal(rows[0].sender_id,b.id);assert.equal(rows[0].is_pinned,true);
  const photoId=crypto.randomUUID(),form=()=>{const f=new FormData();f.append('gameId',gameId);f.append('id',photoId);f.append('body','');f.append('image',new Blob([png],{type:'image/png'}),'fixture.png');return f};
  assert.equal((await call(cc.token,form(),'PUT')).status,404);assert.equal((await call(bb.token,form(),'PUT')).status,200);assert.equal((await call(bb.token,form(),'PUT')).status,200);
  const image={action:'photo',gameId,id:photoId};
  assert.equal((await call(cc.token,image)).status,404);
  const response=await call(aa.token,image);assert.equal(response.status,200);assert.deepEqual(new Uint8Array(await response.arrayBuffer()),png);assert.equal(response.headers.get('cache-control'),'private, no-store');
  const next=(await (await call(aa.token,list)).json()).rows;assert.equal(next.length,2);assert.ok(next.find(r=>r.id===photoId).image_url.startsWith('/api/cloudflare/game-chat?'));assert.ok(!JSON.stringify(next).includes('private-chat/'));
  await db.prepare('INSERT INTO blocks(id,blocker_id,blocked_id) VALUES (?,?,?)').bind(crypto.randomUUID(),a.id,b.id).run();
  assert.equal((await (await call(aa.token,list)).json()).rows.length,0);assert.equal((await call(aa.token,image)).status,404);
  await db.prepare('DELETE FROM friendly_game_participants WHERE game_id=? AND member_id=?').bind(gameId,b.id).run();
  assert.equal((await call(bb.token,list)).status,404);assert.equal((await call(bb.token,image)).status,404);
 }finally{db.close()}
});
