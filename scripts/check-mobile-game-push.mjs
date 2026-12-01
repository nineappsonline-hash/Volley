import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import ts from 'typescript';
import vm from 'node:vm';

const db = new PGlite();
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const token = 'test-device-token-0000000000001';
await db.exec(`
  CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
  CREATE SCHEMA auth; CREATE SCHEMA vault; CREATE SCHEMA net;
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT nullif(current_setting('test.uid',true),'')::uuid $$;
  CREATE FUNCTION public.is_account_blocked() RETURNS boolean LANGUAGE sql AS $$ SELECT coalesce(current_setting('test.blocked',true),'')='yes' $$;
  CREATE FUNCTION public.push_allowed(p_user uuid) RETURNS boolean LANGUAGE sql AS $$ SELECT coalesce(current_setting('test.quiet',true),'')<>'yes' $$;
  CREATE TABLE profiles(id uuid PRIMARY KEY);
  CREATE TABLE venues(id uuid PRIMARY KEY, name text);
  CREATE TABLE friendly_games(id uuid PRIMARY KEY, playground_id uuid, sport text, title text, game_date date, start_time time, area text, location text);
  CREATE TABLE notifications(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),recipient_id uuid,type text,title text,body text,link text);
  CREATE TABLE vault.decrypted_secrets(name text, decrypted_secret text);
  CREATE TABLE net.requests(url text, headers jsonb, body jsonb);
  CREATE FUNCTION net.http_post(url text, headers jsonb, body jsonb, timeout_milliseconds integer)
    RETURNS bigint LANGUAGE plpgsql AS $$ BEGIN INSERT INTO net.requests VALUES(url,headers,body); RETURN 1; END $$;
`);
await db.exec(readFileSync('supabase/migrations/20261201101513_mobile_game_push.sql','utf8'));
await db.query('INSERT INTO profiles VALUES($1),($2)', [id(1),id(2)]);
await assert.rejects(() => db.query("SELECT upsert_mobile_push_token($1,'android')",[token]), /Not authorized/);
await db.query("SELECT set_config('test.uid',$1,false)",[id(1)]);
await db.exec('SET ROLE authenticated');
await assert.rejects(() => db.query('SELECT * FROM mobile_push_tokens'), /permission denied/);
await assert.rejects(() => db.query("SELECT upsert_mobile_push_token('short','android')"), /check constraint/);
await assert.rejects(() => db.query("SELECT upsert_mobile_push_token($1,'web')",[token]), /check constraint/);
await db.query("SELECT upsert_mobile_push_token($1,'android')",[token]);
await db.exec('RESET ROLE');
await db.query("SELECT set_config('test.uid',$1,false)",[id(2)]);
await db.exec('SET ROLE authenticated');
await db.query('SELECT remove_mobile_push_token($1)', [token]);
await db.exec('RESET ROLE');
assert.equal((await db.query('SELECT count(*)::int AS n FROM mobile_push_tokens')).rows[0].n,1);
// Signing in on a shared device rebinds the token; the former owner cannot delete it.
await db.exec('SET ROLE authenticated');
await db.query("SELECT upsert_mobile_push_token($1,'ios')",[token]);
await db.exec('RESET ROLE');
assert.equal((await db.query('SELECT user_id FROM mobile_push_tokens')).rows[0].user_id,id(2));
await db.exec("SELECT set_config('test.blocked','yes',false); SET ROLE authenticated");
await assert.rejects(() => db.query("SELECT upsert_mobile_push_token($1,'ios')",[token]), /Not authorized/);
await db.exec("RESET ROLE; SELECT set_config('test.blocked','no',false)");

await db.query("INSERT INTO venues VALUES($1,'ملعب النيل')",[id(10)]);
await db.query("INSERT INTO friendly_games VALUES($1,$2,'volleyball','ماتش الجمعة','2026-12-04','18:30','المعادي','شارع النيل')",[id(20),id(10)]);
const insert = async (type='game_alert', link=`/games/${id(20)}`, recipient=id(2)) => (await db.query(
  'INSERT INTO notifications(recipient_id,type,title,body,link) VALUES($1,$2,$3,$4,$5) RETURNING *',
  [recipient,type,'Original title','Original body',link])).rows[0];
const alert = await insert();
assert.match(alert.title,/volleyball/);
for (const text of ['ماتش الجمعة','04/12/2026','18:30','Cairo','ملعب النيل','المعادي','شارع النيل']) assert.ok(alert.body.includes(text));
assert.equal(alert.link,`/games/${id(20)}`);
assert.equal((await db.query('SELECT count(*)::int AS n FROM net.requests')).rows[0].n,0,'Missing configuration must not call external services');
assert.equal((await insert('game_join')).body,'Original body');
assert.equal((await insert('game_alert','/games')).body,'Original body');
assert.equal((await insert('game_alert',`/games/${id(999)}`)).body,'Original body');
await db.exec("INSERT INTO vault.decrypted_secrets VALUES ('mobile_push_function_url','https://correct-project.supabase.co/functions/v1/notify-mobile'),('mobile_push_webhook_secret','test-secret')");
const dispatched = await insert();
const request = (await db.query('SELECT * FROM net.requests')).rows[0];
assert.equal(request.url,'https://correct-project.supabase.co/functions/v1/notify-mobile');
assert.equal(request.headers['x-playza-webhook-secret'],'test-secret');
assert.deepEqual(request.body,{notification_id:dispatched.id},'Recipient and content must be fetched server-side');
await db.exec("SELECT set_config('test.quiet','yes',false)");
await insert();
assert.equal((await db.query('SELECT count(*)::int AS n FROM net.requests')).rows[0].n,1,'Quiet hours suppress push');
await db.exec("SELECT set_config('test.quiet','no',false)");
await insert('game_alert',`/games/${id(20)}`,id(1));
assert.equal((await db.query('SELECT count(*)::int AS n FROM net.requests')).rows[0].n,1,'No token means no dispatch');

const exports = {};
vm.runInNewContext(ts.transpileModule(readFileSync('supabase/functions/notify-mobile/message.ts','utf8'),
  {compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText,{exports,URL});
const message = exports.mobileMessage(token,dispatched);
assert.equal(message.notification.body,dispatched.body);
assert.equal(message.android.priority,'HIGH');
assert.equal(message.apns.headers['apns-push-type'],'alert');
assert.equal(message.data.url,`https://playza.life/games/${id(20)}`);
for (const link of ['https://evil.example','//evil.example','/\\evil.example']) {
  assert.equal(new URL(exports.mobileMessage(token,{...dispatched,link}).data.url).origin,'https://playza.life');
}
await db.close();
console.log('Mobile push SQL permissions, device binding, game details, webhook dispatch, preferences and background payload checks passed.');
