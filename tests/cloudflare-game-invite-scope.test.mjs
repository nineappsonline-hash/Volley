import test from 'node:test';
import assert from 'node:assert/strict';
import {TestD1,TestR2,seedAccount,seedGame,TEST_KEY} from './helpers/runtime-db.mjs';
import {accountGames} from '../cloudflare/runtime/account-games.mjs';
import {accountMyGames} from '../cloudflare/runtime/account-my-games.mjs';
import {publicGamesQuery} from '../cloudflare/runtime/public-games.mjs';

test('approved private invite code is returned only to authenticated creator, never pending, public or joined noncreator',async()=>{
 const db=new TestD1(),bucket=new TestR2();
 try{
  const owner=await seedAccount(db),player=await seedAccount(db),outsider=await seedAccount(db);
  const approved=await seedGame(db,{creator_id:owner.id,is_public:0,invite_code:'QAAPPROVED'});
  const pending=await seedGame(db,{creator_id:owner.id,is_public:0,invite_code:'QAPENDING',creation_payment_approved:0});
  const publicMatch=await seedGame(db,{creator_id:owner.id,is_public:1,invite_code:'QAPUBLIC'});
  const cancelled=await seedGame(db,{creator_id:owner.id,is_public:0,invite_code:'QACANCEL',status:'cancelled'});
  for(const g of [approved,publicMatch])await db.prepare("INSERT INTO friendly_game_participants(id,game_id,member_id,role,joined_at,is_waitlisted,pay_status) VALUES (?,?,?,'player','2026-01-01',0,'approved')").bind(crypto.randomUUID(),g.id,player.id).run();
  for(const list of [s=>accountGames(db,s,TEST_KEY,bucket),s=>accountMyGames(db,s)]){
   const own=(await list({account:owner})).games,member=(await list({account:player})).games,guest=(await list({account:outsider})).games;
   assert.equal(own.find(g=>g.id===approved.id).invite_code,'QAAPPROVED');
   assert.equal(own.find(g=>g.id===pending.id).invite_code,undefined);
   assert.equal(own.find(g=>g.id===publicMatch.id).invite_code,undefined);
   if(own.some(g=>g.id===cancelled.id))assert.equal(own.find(g=>g.id===cancelled.id).invite_code,undefined);
   assert.ok(member.some(g=>g.id===approved.id));
   assert.ok(!JSON.stringify(member).includes('QAAPPROVED'));
   assert.ok(!JSON.stringify(member).includes('QAPENDING'));
   assert.ok(!JSON.stringify(member).includes('QAPUBLIC'));
   assert.ok(member.every(g=>!Object.hasOwn(g,'invite_code')));
   assert.ok(guest.every(g=>!Object.hasOwn(g,'invite_code')));
   assert.ok(!JSON.stringify(guest).includes(approved.id));
   assert.ok(!JSON.stringify(guest).includes('QAAPPROVED'));
  }
  const privateDetails=await publicGamesQuery(db,{action:'detail',gameId:approved.id},TEST_KEY,bucket);assert.equal(privateDetails.game,null);
  const pendingDetails=await publicGamesQuery(db,{action:'detail',gameId:pending.id},TEST_KEY,bucket);assert.equal(pendingDetails.game,null);
  const realInvite=await publicGamesQuery(db,{action:'invite',code:'QAAPPROVED'},TEST_KEY,bucket);assert.equal(realInvite.game.id,approved.id);
  assert.ok(!JSON.stringify(realInvite).includes('QAAPPROVED'));
  assert.equal((await publicGamesQuery(db,{action:'invite',code:'QAPENDING'},TEST_KEY,bucket)).game,null);
  assert.equal((await publicGamesQuery(db,{action:'invite',code:'QACANCEL'},TEST_KEY,bucket)).game,null);
 }finally{db.close()}
});
