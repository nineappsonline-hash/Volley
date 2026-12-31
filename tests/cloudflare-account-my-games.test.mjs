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

test('history pages beyond D1 binding cap and former 500 match limit without dropping or leaking records',async()=>{
 const db=new TestD1();try{
  const a=await seedAccount(db),b=await seedAccount(db),c=await seedAccount(db);
  const expected=[],expectedRents=new Map();
  for(let i=0;i<505;i++){
   const own=i%2===0;
   const game=await seedGame(db,{creator_id:own?a.id:b.id,is_public:0,status:'open',game_date:i%3===0?'2025-01-01':'2025-02-01',start_time:i%2===0?'20:00:00':'18:00:00'});
   expected.push(game);
   if(!own||i===0)await db.prepare("INSERT INTO friendly_game_participants(id,game_id,member_id,role,joined_at,is_waitlisted,pay_status) VALUES (?,?,?,'player','2025-01-01',0,'approved')").bind(crypto.randomUUID(),game.id,a.id).run();
   if(i%50===0){
    const waited=crypto.randomUUID();
    await db.prepare("INSERT INTO friendly_game_participants(id,game_id,member_id,role,joined_at,is_waitlisted,pay_status) VALUES (?,?,?,'player','2025-01-02',0,'pending')").bind(waited,game.id,c.id).run();
    // Reproduce an imported historic waitlist row, not a newly offered waitlist booking.
    await db.prepare('UPDATE friendly_game_participants SET is_waitlisted=1 WHERE id=?').bind(waited).run();
   }
   if(i===0){await db.prepare("UPDATE friendly_games SET status='cancelled' WHERE id=?").bind(game.id).run(); game.status='cancelled';}
   if(i===2||i===1||i===504){
    const permitted=[];
    for(const member of [a,b]){
     const id=crypto.randomUUID();
     await db.prepare("INSERT INTO friendly_game_rent_payments(id,game_id,member_id,amount,pay_status,created_at) VALUES(?,?,?,100,'approved','2025-01-01')").bind(id,game.id,member.id).run();
     if(own||member.id===a.id)permitted.push(id);
    }
    expectedRents.set(game.id,permitted.sort());
   }
  }
  const unrelated=await seedGame(db,{creator_id:b.id,is_public:0});
  // The local SQLite adapter otherwise permits more parameters than Cloudflare D1.
  const prepare=db.prepare.bind(db);
  db.prepare=sql=>{const stmt=prepare(sql),bind=stmt.bind.bind(stmt);stmt.bind=(...args)=>{assert.ok(args.length<=100,'D1 parameter limit exceeded');return bind(...args);};return stmt;};
  const {games}=await accountMyGames(db,{account:a});
  const order=(x,y)=>y.game_date.localeCompare(x.game_date)||y.start_time.localeCompare(x.start_time)||y.id.localeCompare(x.id);
  assert.deepEqual(games.map(g=>g.id),expected.sort(order).map(g=>g.id));
  assert.equal(new Set(games.map(g=>g.id)).size,505);
  assert.ok(!JSON.stringify(games).includes(unrelated.id));
  for(const g of games){
   if(expectedRents.has(g.id))assert.deepEqual(g.rent_payments.map(r=>r.id).sort(),expectedRents.get(g.id));
   if(g.waitlist_count)assert.equal(g.waitlist_count,1);
  }
  assert.equal(games.find(g=>g.status==='cancelled').participants_count,1);
 }finally{db.close();}
});
