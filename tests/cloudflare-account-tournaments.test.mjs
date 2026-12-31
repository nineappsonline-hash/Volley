import test from 'node:test';
import assert from 'node:assert/strict';
import {TestD1,seedAccount} from './helpers/runtime-db.mjs';
import {accountMyTournaments,accountUpcomingTournaments} from '../cloudflare/runtime/account-tournaments.mjs';

test('member tournaments show own private or historical participation, upcoming cards omit all roster and match data',async()=>{
 const db=new TestD1();try{
  const a=await seedAccount(db),b=await seedAccount(db),academy=crypto.randomUUID(),sport=crypto.randomUUID();
  await db.prepare("INSERT INTO academies(id,name,slug,is_public) VALUES (?,'QA academy','qa',1)").bind(academy).run();
  await db.prepare("INSERT INTO sports(id,name,academy_id) VALUES (?,'Volleyball',?)").bind(sport,academy).run();
  const [historic,upcoming,unrelated]=[crypto.randomUUID(),crypto.randomUUID(),crypto.randomUUID()];
  for(const [id,status,date] of [[historic,'completed','2025-01-01'],[upcoming,'upcoming','2099-01-01'],[unrelated,'completed','2025-02-01']])await db.prepare("INSERT INTO tournaments(id,academy_id,name,sport_id,status,start_date,participant_fee) VALUES (?,?,'QA event',?,?,?,50)").bind(id,academy,sport,status,date).run();
  const [pa,pb,pother,team,match]=Array.from({length:5},()=>crypto.randomUUID());
  for(const [id,t,member] of [[pa,historic,a.id],[pb,historic,b.id],[pother,unrelated,b.id]])await db.prepare("INSERT INTO tournament_participants(id,tournament_id,member_id,added_at) VALUES (?,?,?,'2025-01-01')").bind(id,t,member).run();
  await db.prepare("INSERT INTO tournament_teams(id,tournament_id,name,created_at) VALUES (?,?,'QA team','2025-01-01')").bind(team,historic).run();
  for(const p of [pa,pb,pother])await db.prepare("INSERT INTO tournament_team_members(id,team_id,participant_id) VALUES (?,?,?)").bind(crypto.randomUUID(),team,p).run();
  await db.prepare("INSERT INTO tournament_matches(id,tournament_id,round_name,team_a_id,status,score_a,score_b,notes) VALUES (?,?,'Final',?,'completed',2,1,'own-match-note')").bind(match,historic,team).run();
  const {entries}=await accountMyTournaments(db,{account:a});
  assert.equal(entries.length,1);assert.equal(entries[0].participant_id,pa);assert.equal(entries[0].myTeam.id,team);
  const t=entries[0].tournament;assert.equal(t.id,historic);assert.equal(t.participant_count,2);assert.equal(t.participant_fee,50);assert.equal(t.sport.name,'Volleyball');assert.equal(t.tournament_matches[0].id,match);
  assert.deepEqual(t.teams[0].members.map(m=>m.participant_id).sort(),[pa,pb].sort());
  assert.ok(!JSON.stringify(entries).includes(unrelated));assert.ok(!JSON.stringify(entries).includes(b.id));
  const {tournaments}=await accountUpcomingTournaments(db);
  assert.deepEqual(tournaments.map(x=>x.id),[upcoming]);assert.equal(tournaments[0].academy.name,'QA academy');
  assert.deepEqual(tournaments[0].tournament_matches,[]);assert.ok(!JSON.stringify(tournaments).includes('own-match-note'));
 }finally{db.close();}
});
