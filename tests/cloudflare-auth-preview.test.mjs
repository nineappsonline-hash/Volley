import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../cloudflare/auth-preview-worker.mjs';
import {TestD1,TEST_KEY,PASSWORD,seedAccount} from './helpers/runtime-db.mjs';
import {passwordLogin} from '../src/lib/cloudflare/password-login.mjs';
async function call(db,path,method='POST',body={},token){return worker.fetch(new Request('https://auth.example'+path,{method,headers:{'x-playza-service-key':TEST_KEY,'content-type':'application/json',...(token?{'x-playza-session':token}:{})},...(!['GET','HEAD'].includes(method)?{body:JSON.stringify(body)}:{})}),{PLAYZA_DB:db,RUNTIME_SERVICE_KEY:TEST_KEY});}
test('migrated authentication keeps identity and profile, persists session, revokes logout',async()=>{
 const db=new TestD1();try{const account=await seedAccount(db);const gateway=async(path,body)=>{const r=await call(db,path,'POST',body);assert.equal(r.status,200);return r.json();};
 const login=await passwordLogin({email:account.email,password:PASSWORD,ipHash:'b'.repeat(64)},gateway);assert.equal(login.session.user.id,account.id);
 for(let i=0;i<2;i++){const r=await call(db,'/session','GET',null,login.session.token);assert.equal(r.status,200);const data=await r.json();assert.equal(data.profile.id,account.id);assert.equal(JSON.stringify(data).includes('encrypted_password'),false);}
 assert.equal((await call(db,'/logout','POST',{},login.session.token)).status,200);assert.equal((await call(db,'/session','GET',null,login.session.token)).status,401);
 }finally{db.close();}
});
test('auth-only preview denies business routes and unauthenticated archive access',async()=>{
 const db=new TestD1();try{for(const path of ['/games/join','/checkout','/uploads/receipt','/internal/payments/settle','/signup'])assert.equal((await call(db,path)).status,404);
 const r=await worker.fetch(new Request('https://auth.example/internal/auth/password-account',{method:'POST'}),{PLAYZA_DB:db,RUNTIME_SERVICE_KEY:TEST_KEY});assert.equal(r.status,404);
 }finally{db.close();}
});
test('Google preview accepts only an existing verified subject and keeps the same account',async()=>{
 const db=new TestD1();try{
  const account=await seedAccount(db),id=crypto.randomUUID();
  const identity={id,user_id:account.id,provider:'google',provider_id:'preview-google-subject',identity_data:{sub:'preview-google-subject',email:account.email}};
  await db.prepare('INSERT INTO _playza_auth_identities(id,user_id,record_json) VALUES (?,?,?)').bind(id,account.id,JSON.stringify(identity)).run();
  let r=await call(db,'/internal/auth/google-session','POST',{subject:identity.provider_id,email:account.email,emailVerified:true});assert.equal(r.status,200);const login=await r.json();assert.equal(login.user.id,account.id);
  r=await call(db,'/session','GET',null,login.token);assert.equal(r.status,200);assert.equal((await r.json()).user.app_metadata.provider,'google');
  r=await call(db,'/internal/auth/google-session','POST',{subject:'unlinked',email:account.email,emailVerified:true});assert.equal(r.status,409);assert.equal((await r.json()).error,'GOOGLE_ACCOUNT_LINK_REQUIRED');
  r=await call(db,'/internal/auth/google-session','POST',{subject:identity.provider_id,email:account.email,emailVerified:false});assert.equal(r.status,401);
 }finally{db.close();}
});
test('lost Google link recovery is limited to one approved verified Gmail owner',async()=>{
 const {migratedGoogleSession}=await import('../cloudflare/runtime/google-recovery.mjs');
 const db=new TestD1();try{const account=await seedAccount(db,{email:'recovery-owner@gmail.com'}),input={subject:'google-recovery-subject',email:account.email,emailVerified:true};
 await assert.rejects(migratedGoogleSession(db,input,undefined),/GOOGLE_ACCOUNT_LINK_REQUIRED/);
 await assert.rejects(migratedGoogleSession(db,{...input,email:'other@gmail.com'},account.id),/GOOGLE_ACCOUNT_LINK_REQUIRED/);
 await assert.rejects(migratedGoogleSession(db,{...input,emailVerified:false},account.id),/INVALID_GOOGLE_IDENTITY/);
 for(let i=0;i<2;i++){const login=await migratedGoogleSession(db,input,account.id);assert.equal(login.user.id,account.id);assert.equal((await call(db,'/session','GET',null,login.token)).status,200);}
 await assert.rejects(migratedGoogleSession(db,{...input,subject:'different-google-owner'},account.id),/GOOGLE_ACCOUNT_LINK_REQUIRED/);
 assert.equal((await db.prepare('SELECT count(*) n FROM playza_runtime_google_recovery').first()).n,1);
 assert.equal((await db.prepare('SELECT count(*) n FROM _playza_auth_identities').first()).n,0);
 }finally{db.close();}
});
