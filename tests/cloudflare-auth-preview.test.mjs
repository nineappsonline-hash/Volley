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
 const db=new TestD1();try{for(const path of ['/games/join','/checkout','/uploads/receipt','/signup'])assert.equal((await call(db,path)).status,404);
 assert.equal((await call(db,'/account/checkout')).status,401);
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

test('academy roster and per-session costs require a live account and never cross academy boundaries',async()=>{
 const db=new TestD1();try{
  const a=await seedAccount(db),b=await seedAccount(db),c=await seedAccount(db),academy=crypto.randomUUID(),other=crypto.randomUUID();
  await db.prepare("UPDATE profiles SET academy_id=?,is_active=1,role='member' WHERE id=?").bind(academy,a.id).run();
  await db.prepare('UPDATE profiles SET academy_id=?,is_active=1 WHERE id=?').bind(other,b.id).run();
  await db.prepare('UPDATE profiles SET academy_id=?,is_active=0 WHERE id=?').bind(academy,c.id).run();
  for(const [id,amount] of [[academy,123],[other,987]])await db.prepare('INSERT INTO monthly_costs(id,academy_id,month,year,cost_per_session) VALUES (?,?,1,2026,?)').bind(crypto.randomUUID(),id,amount).run();
  const login=async(account)=>{const res=await call(db,'/internal/auth/session','POST',{userId:account.id,verifiedHash:account.encrypted_password});assert.equal(res.status,200);return (await res.json()).token;};
  const token=await login(a),inactive=await login(c);
  for(const path of ['/account/member-roster','/account/member-session-costs'])assert.equal((await call(db,path,'GET',null)).status,401);
  const roster=await call(db,'/account/member-roster','GET',null,token);assert.equal(roster.status,200);assert.deepEqual((await roster.json()).rows.map(x=>x.id),[a.id]);
  const costs=await call(db,'/account/member-session-costs','GET',null,token);assert.equal(costs.status,200);assert.deepEqual((await costs.json()).rows,[{month:1,year:2026,cost_per_session:123}]);
  for(const path of ['/account/member-roster','/account/member-session-costs'])assert.deepEqual((await (await call(db,path,'GET',null,inactive)).json()).rows,[]);
 }finally{db.close();}
});

test('native Google signup creates only a new verified member, preserves identity and never claims an existing email',async()=>{
 const {migratedGoogleSession}=await import('../cloudflare/runtime/google-recovery.mjs');
 const db=new TestD1();try{
  const existing=await seedAccount(db);
  const input={subject:'brand-new-google-subject',email:'new-google-member@example.test',name:'New Member',emailVerified:true};
  await assert.rejects(migratedGoogleSession(db,input,undefined,false),/GOOGLE_ACCOUNT_LINK_REQUIRED/);
  await assert.rejects(migratedGoogleSession(db,{...input,email:existing.email},undefined,true),/GOOGLE_ACCOUNT_LINK_REQUIRED/);
  await assert.rejects(migratedGoogleSession(db,{...input,email:'mo.dowaik@gmail.com'},undefined,true),/GOOGLE_ACCOUNT_LINK_REQUIRED/);
  await assert.rejects(migratedGoogleSession(db,{...input,emailVerified:false},undefined,true),/INVALID_GOOGLE_IDENTITY/);
  const result=await migratedGoogleSession(db,input,undefined,true);
  assert.equal(result.user.email,input.email);assert.equal(result.user.app_metadata.role,'member');
  assert.notEqual(result.user.id,existing.id);
  const second=await migratedGoogleSession(db,input,undefined,true);assert.equal(second.user.id,result.user.id);
  const session=await call(db,'/session','GET',null,result.token);assert.equal(session.status,200);
  const profile=(await session.json()).profile;assert.equal(profile.name,'New Member');assert.equal(profile.role,'member');assert.equal(profile.community_visible,false);
  const completion=await call(db,'/account/complete','POST',{phone:'01012345678',gender:'male',birth_date:'2000-01-01'},result.token);assert.equal(completion.status,200);
  assert.equal((await db.prepare('SELECT count(*) n FROM _playza_auth_users').first()).n,2);
  assert.equal((await db.prepare('SELECT count(*) n FROM _playza_auth_identities').first()).n,1);
 }finally{db.close();}
});
