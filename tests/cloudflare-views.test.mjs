import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { academyViewQuery } from '../cloudflare/academy-view-query.mjs';
import { rankSportLeaderboard } from '../cloudflare/sport-leaderboard.mjs';

const actor = '00000000-0000-0000-0000-000000000001';
const other = '00000000-0000-0000-0000-000000000002';
function database() {
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync(new URL('../cloudflare/snapshot-schema.sql', import.meta.url), 'utf8'));
  db.exec(readFileSync(new URL('../cloudflare/migrations/0002_live_views.sql', import.meta.url), 'utf8'));
  return db;
}

test('leaderboards update after writes and hide members who opted out', () => {
  const db = database();
  try {
    db.exec(`INSERT INTO profiles(id,name,community_visible) VALUES ('p','Player',1),('hidden','Private',0);
      INSERT INTO friendly_games(id,sport,status) VALUES ('g','volleyball','completed'),('future','volleyball','open');
      INSERT INTO friendly_game_participants(id,game_id,member_id) VALUES ('a','g','p'),('b','g','hidden'),('c','future','p');`);
    const ranking = db.prepare('SELECT * FROM community_leaderboard').all();
    assert.equal(ranking.length, 1);
    assert.equal(ranking[0].points, 2);
    assert.equal(db.prepare('SELECT games_played FROM sport_leaderboard_scores').get().games_played, 1);
    db.exec(`UPDATE friendly_games SET status='completed' WHERE id='future'`);
    assert.equal(db.prepare('SELECT points FROM community_leaderboard').get().points, 4);
  } finally { db.close(); }
});

test('sport ranking uses en-US collation, partitions by sport and breaks exact ties by ID', () => {
  const rows = rankSportLeaderboard([
    {member_id:'b',name:'Ali',sport:'volleyball',games_played:1},
    {member_id:'c',name:'adam',sport:'volleyball',games_played:1},
    {member_id:'a',name:'Ali',sport:'volleyball',games_played:1},
    {member_id:'d',name:'Other',sport:'tennis',games_played:2},
  ]);
  assert.deepEqual(rows.filter(r=>r.sport==='volleyball').map(r=>[r.member_id,r.rank]), [['c',1],['a',2],['b',3]]);
  assert.equal(rows.find(r=>r.sport==='tennis').rank,1);
});

test('community display names preserve nickname/name fallback and visibility', () => {
  const db = database();
  try {
    db.exec(`INSERT INTO profiles(id,name,nickname,community_visible) VALUES
      ('p','Name','  Nickname  ',1),('n',' Name ',' ',1),('h','Hidden','Secret',0);`);
    const records = db.prepare('SELECT id,display_name FROM community_members ORDER BY id').all();
    assert.deepEqual(records.map(r=>[r.id,r.display_name]), [['n','Name'],['p','Nickname']]);
  } finally { db.close(); }
});

test('participants and blocks remain live, original snapshots remain intact', () => {
  const db = database();
  try {
    db.exec(`INSERT INTO profiles(id,name) VALUES ('p','Player');
      INSERT INTO blocks(id,blocker_id,blocked_id) VALUES ('b','actor','p');
      INSERT INTO friendly_game_participants(id,member_id) VALUES ('a','p'),('guest',NULL);`);
    assert.equal(db.prepare('SELECT blocked_name FROM blocked_members').get().blocked_name, 'Player');
    assert.equal(db.prepare('SELECT count(*) n FROM game_account_participants').get().n, 1);
    assert.equal(db.prepare('SELECT count(*) n FROM _playza_snapshot_game_account_participants').get().n, 0);
  } finally { db.close(); }
});

test('academy-dependent queries isolate tenants and reject missing/inactive actors', () => {
  const db = database();
  try {
    db.prepare('INSERT INTO profiles(id,name,role,is_active,academy_id) VALUES (?,?,?,?,?)').run(actor,'A','member',1,'academy-a');
    db.prepare('INSERT INTO profiles(id,name,role,is_active,academy_id) VALUES (?,?,?,?,?)').run(other,'B','member',1,'academy-b');
    db.exec(`INSERT INTO monthly_costs(month,year,cost_per_session,academy_id) VALUES (1,2026,100,'academy-a'),(1,2026,999,'academy-b');`);
    const run = (view,id) => { const q=academyViewQuery(view,id); return db.prepare(q.sql).all(...q.params); };
    assert.deepEqual(run('member_roster',actor).map(r=>r.name), ['A']);
    assert.deepEqual(run('member_session_costs',actor).map(r=>r.cost_per_session), [100]);
    db.prepare('UPDATE profiles SET is_active=0 WHERE id=?').run(actor);
    assert.equal(run('member_roster',actor).length, 0);
    assert.equal(run('member_session_costs',actor).length, 0);
    assert.throws(()=>academyViewQuery('member_roster',null), /Verified/);
    assert.throws(()=>academyViewQuery('profiles; DROP TABLE profiles',other), /Unsupported/);
  } finally { db.close(); }
});
