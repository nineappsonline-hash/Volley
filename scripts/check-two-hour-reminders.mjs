import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
const db = new PGlite();
await db.exec(`
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE SCHEMA cron;
CREATE FUNCTION cron.schedule(text,text,text) RETURNS int LANGUAGE sql AS $$ SELECT 1 $$;
CREATE TABLE friendly_games(id uuid primary key,game_date date,start_time time,sport text,title text,location text,status text,playground_id uuid,area text);
CREATE TABLE friendly_game_participants(id uuid primary key,game_id uuid,member_id uuid,is_waitlisted boolean default false,kickoff_remind_opt_in boolean default true,kickoff_reminded_at timestamptz);
CREATE TABLE notifications(recipient_id uuid,type text,title text,body text,link text);
CREATE TABLE training_sessions(id uuid,academy_id uuid,date date,time time,location text,status text);
CREATE TABLE session_bookings(id uuid,session_id uuid,member_id uuid,status text,session_reminded_at timestamptz);
CREATE TABLE venues(id uuid,name text);
`);
await db.exec(readFileSync('supabase/migrations/20261203170315_two_hour_game_reminders.sql','utf8'));
await db.exec('CREATE TRIGGER enrich BEFORE INSERT ON notifications FOR EACH ROW EXECUTE FUNCTION enrich_game_alert()');
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
async function game(n, minutes, status='open') {
 await db.query(`INSERT INTO friendly_games(id,game_date,start_time,sport,title,location,status)
 SELECT $1,t::date,t::time,'volleyball','Friday game','Cairo',$3 FROM (SELECT (now()+($2 || ' minutes')::interval) AT TIME ZONE 'Africa/Cairo' t) x`,[id(n),String(minutes),status]);
}
async function player(n,g,member,waitlisted=false,optin=true) {
 await db.query('INSERT INTO friendly_game_participants(id,game_id,member_id,is_waitlisted,kickoff_remind_opt_in) VALUES($1,$2,$3,$4,$5)',[id(n),id(g),member===null?null:id(member),waitlisted,optin]);
}
await game(1,119); await game(2,121); await game(3,104); await game(4,119,'cancelled'); await game(5,119,'completed');
await player(10,1,100); await player(11,1,101,true); await player(12,1,102,false,false); await player(13,1,null);
await player(14,2,103); await player(15,3,104); await player(16,4,105); await player(17,5,106);
assert.equal((await db.query('SELECT send_upcoming_reminders() n')).rows[0].n,1);
const rows=(await db.query('SELECT * FROM notifications')).rows;
assert.equal(rows.length,1);
assert.equal(rows[0].recipient_id,id(100),'Use the account ID, not participant ID');
assert.equal(rows[0].link,`/games/${id(1)}`);
assert.match(rows[0].title,/2 hours/,'Enrichment must preserve reminder wording');
assert.equal((await db.query('SELECT send_upcoming_reminders() n')).rows[0].n,0,'Repeated runs must not duplicate');
assert.equal((await db.query('SELECT count(*)::int n FROM friendly_game_participants WHERE kickoff_reminded_at IS NOT NULL')).rows[0].n,1);
await db.query('INSERT INTO notifications VALUES($1,$2,$3,$4,$5)',[id(100),'game_alert','Original title','Original body',`/games/${id(1)}`]);
assert.match((await db.query('SELECT title FROM notifications OFFSET 1')).rows[0].title,/New volleyball/,'New-game announcement enrichment is retained');
await db.exec('SET ROLE authenticated');
await assert.rejects(()=>db.query('SELECT send_upcoming_reminders()'),/permission denied/);
await db.close();
console.log('Two-hour timing, recipients, opt-out, game status, guest exclusion, idempotency, announcement wording and permissions passed.');
