import test from 'node:test';
import assert from 'node:assert/strict';
import {TestD1,seedAccount,seedGame} from './helpers/runtime-db.mjs';
import {accountMyGames} from '../cloudflare/runtime/account-my-games.mjs';

test('historical own games include joined private and cancelled, hide unrelated games',async()=>{
 const db=new TestD1();try{
  const a=await seedAccount(db),b=await seedAccount(db);
  const created=await seedGame(db,{creator_id:a.id,status:'cancelled',game_date:'2024-01-01',is_public:0});
  const joined=await seedGame(db,{creator_id:b.id,status:'open',game_date:'2099-06-01',is_public:0});
  const unrelated=await seedGame(db,{creator_id:b.id,is_public:0});
  await db.prepare("INSERT INTO friendly_game_participants(id,game_id,member_id,role,joined_at,is_waitlisted,pay_status) VALUES (?,?,?,'player','2026-01-01',0,'approved')").bind(crypto.randomUUID(),joined.id,a.id).run();
  const result=await accountMyGames(db,{account:a});
  assert.deepEqual(result.games.map(g=>g.id).sort(),[created.id,joined.id].sort());
  assert.ok(!JSON.stringify(result).includes(unrelated.id));
  assert.equal(result.games.find(g=>g.id===joined.id).participants_count,1);
  assert.equal(result.games.find(g=>g.id===created.id).status,'cancelled');
 }finally{db.close();}
});
