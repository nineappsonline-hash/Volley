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
