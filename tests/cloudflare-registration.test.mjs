import test from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import worker from '../cloudflare/auth-preview-worker.mjs';
import {TestD1,TEST_KEY} from './helpers/runtime-db.mjs';

const input=()=>({email:'  NEW.member@example.com ',name:'New Player',username:'new_player',phone:'01000000123',
 country:'Egypt',gender:'male',birth_date:'2000-01-01',ipHash:'f'.repeat(64),
 passwordHash:bcrypt.hashSync('SafePassword123!',12)});
async function register(db,body) {
 return worker.fetch(new Request('https://qa.invalid/internal/auth/register',{method:'POST',
 headers:{'content-type':'application/json','x-playza-service-key':TEST_KEY},body:JSON.stringify(body)}),
 {PLAYZA_DB:db,RUNTIME_SERVICE_KEY:TEST_KEY});
}
test('registration creates a unique non-admin account with an authenticated session',async()=>{
 const db=new TestD1();try{
  const r=await register(db,input());assert.equal(r.status,200);const json=await r.json();
  assert.equal(json.user.email,'new.member@example.com');assert.equal(json.user.email_confirmed_at,null);
  assert.equal(json.user.app_metadata.role,'member');assert.equal(json.profile.role,'member');
  assert.equal(json.profile.username,'new_player');
  const token=json.token;const verified=await worker.fetch(new Request('https://qa.invalid/session',{headers:{
   'x-playza-service-key':TEST_KEY,'x-playza-session':token
  }}),{PLAYZA_DB:db,RUNTIME_SERVICE_KEY:TEST_KEY});
  assert.equal(verified.status,200);
  const existing=await register(db,{...input(),username:'different_name'});
  assert.equal(existing.status,409);
  assert.equal((await db.prepare("SELECT count(*) n FROM _playza_auth_users").first()).n,1);
  assert.equal((await db.prepare("SELECT count(*) n FROM profiles").first()).n,1);
 }finally{db.close();}
});
test('registration rejects privilege escalation, duplicate usernames and invalid identity',async()=>{
 const db=new TestD1();try{
  assert.equal((await register(db,{...input(),passwordHash:'plaintext'})).status,400);
  assert.equal((await register(db,{...input(),birth_date:'2026-02-30'})).status,400);
  const a=await register(db,{...input(),role:'super_admin',email_confirmed_at:'2026-01-01'});assert.equal(a.status,200);
  const b=await register(db,{...input(),email:'another@example.com'});assert.equal(b.status,409);
  const account=(await db.prepare('SELECT record_json FROM _playza_auth_users LIMIT 1').first());
  const saved=JSON.parse(account.record_json);
  assert.equal(saved.email_confirmed_at,null);assert.equal(saved.raw_app_meta_data.role,'member');
 }finally{db.close();}
});
