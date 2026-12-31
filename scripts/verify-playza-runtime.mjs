/** Live isolated validation; fixtures and secrets live outside Git. No real charges. */
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { passwordLogin } from '../src/lib/cloudflare/password-login.mjs';

const stateFile=process.env.PLAYZA_VALIDATION_STATE;
if(!stateFile)throw new Error('PLAYZA_VALIDATION_STATE must point to private synthetic fixture state');
const state=JSON.parse(readFileSync(stateFile,'utf8'));
const base=process.env.PLAYZA_RUNTIME_URL??'https://playza-runtime-validation.nineapps-playza.workers.dev';
async function call(path,{method='POST',body={},token,key=state.serviceKey,binary}={}) {
  return fetch(new URL(path,base),{method,redirect:'error',signal:AbortSignal.timeout(20000),headers:{
    ...(key?{'x-playza-service-key':key}:{}),...(token?{'x-playza-session':token}:{}),
    'content-type':binary?'image/png':'application/json',
  },...(!['GET','HEAD'].includes(method)?{body:binary??JSON.stringify(body)}:{})});
}
async function gateway(path,body){const response=await call(path,{body});const value=await response.json();if(!response.ok)throw new Error('Validation gateway rejected '+path+' ('+response.status+')');return value;}
function pass(name){console.log('PASS '+name);}
try {
  const health=await call('/health',{method:'GET',key:null});assert.equal(health.status,200);assert.equal((await health.json()).productionReady,false);pass('live Worker and validation-only gate');
  assert.equal((await call('/internal/auth/password-account',{key:null})).status,404);pass('credential endpoint rejects public callers');
  const [a,b,c]=state.accounts;
  assert.equal((await passwordLogin({email:a.email,password:'wrong',ipHash:'1'.repeat(64)},gateway)).status,401);pass('wrong password denied');
  const sessions=[];
  for(const account of [a,b,c]){const result=await passwordLogin({email:account.email,password:state.password,ipHash:'1'.repeat(64)},gateway);assert.equal(result.status,200);sessions.push(result.session);}
  pass('bcrypt login against D1 archives');
  const me=await (await call('/session',{method:'GET',token:sessions[0].token})).json();assert.equal(me.user.id,a.id);assert.equal(JSON.stringify(me).includes('encrypted_password'),false);pass('own session/profile without credential leakage');
  const [free,paid,privateGame]=state.games;
  const input=game=>({gameId:game.id,requestId:crypto.randomUUID(),guests:[]});
  assert.equal((await call('/games/join',{token:sessions[2].token,body:input(privateGame)})).status,403);pass('private invitation enforced');
  const race=await Promise.all([0,1].map(i=>call('/games/join',{token:sessions[i].token,body:input(free)})));
  assert.deepEqual(race.map(r=>r.status).sort(),[200,409]);pass('live concurrent last-seat race');
  const checkoutInput={...input(paid),guests:[{name:'Synthetic guest'}]};
  const created=await call('/checkout',{token:sessions[0].token,body:checkoutInput});assert.equal(created.status,200);const order=await created.json();assert.equal(order.amount,200);assert.equal(order.mode,'test');pass('authoritative group pricing and atomic hold');
  const again=await call('/checkout',{token:sessions[0].token,body:checkoutInput});assert.equal((await again.json()).id,order.id);pass('checkout retry reuses the hold');
  const capture={orderId:order.id,transactionId:'SIMULATED-'+crypto.randomUUID(),amount:200,currency:'EGP',mode:'test'};
  assert.equal((await call('/internal/payments/settle',{body:{...capture,amount:1}})).status,409);pass('wrong callback amount rejected');
  const events=await Promise.all([call('/internal/payments/settle',{body:capture}),call('/internal/payments/settle',{body:capture})]);
  for(const response of events){assert.equal(response.status,200);assert.equal((await response.json()).status,'paid');}
  pass('simulated concurrent callback settles once');
  const second=await (await call('/checkout',{token:sessions[1].token,body:input(paid)})).json();
  assert.equal((await call('/internal/payments/settle',{body:{...capture,orderId:second.id,amount:100}})).status,409);pass('transaction cannot settle a second order');
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a7WQAAAAASUVORK5CYII=','base64');
  const upload=await call('/uploads/receipt',{method:'PUT',token:sessions[0].token,binary:png});assert.equal(upload.status,201);const {key}=await upload.json();
  assert.equal((await call('/uploads/receipt?key='+encodeURIComponent(key),{method:'GET',token:sessions[1].token})).status,404);
  const own=await call('/uploads/receipt?key='+encodeURIComponent(key),{method:'GET',token:sessions[0].token});assert.equal(own.status,200);assert.deepEqual(Buffer.from(await own.arrayBuffer()),png);pass('private R2 upload/read and cross-account denial');
  assert.equal((await call('/logout',{token:sessions[0].token})).status,200);
  assert.equal((await call('/session',{method:'GET',token:sessions[0].token})).status,401);pass('logout revokes server session');
  console.log('Live validation complete. Payment callbacks were simulated; no gateway transaction or production data was used.');
}catch(error){console.error('Validation failed:',error instanceof assert.AssertionError?error.message:error instanceof Error?error.message:'unknown error');process.exitCode=1;}
