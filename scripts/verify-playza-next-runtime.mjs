/** Run both Next servers and HTTP probes in one environment/network namespace. */
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const stateFile=process.env.PLAYZA_VALIDATION_STATE;
if(!stateFile)throw new Error('PLAYZA_VALIDATION_STATE is required');
const state=JSON.parse(readFileSync(stateFile,'utf8'));
const servers=[];
async function start(port,mode){
  const child=spawn(process.execPath,['node_modules/next/dist/bin/next','start','--port',String(port)],{env:{...process.env,VERCEL_ENV:mode},stdio:['ignore','pipe','pipe']});servers.push(child);
  await new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(new Error('Next server startup timed out')),20000);
    child.stdout.on('data',chunk=>{if(String(chunk).includes('Ready in')){clearTimeout(timer);resolve();}});
    child.once('exit',()=>{clearTimeout(timer);reject(new Error('Next server exited before readiness'));});
    child.stderr.on('data',()=>{});
  });
}
try {
  await start(4100,'preview');await start(4101,'production');
  const base='http://localhost:4100';
  let response=await fetch(base+'/api/cloudflare/auth',{method:'POST',headers:{origin:base,'content-type':'application/json'},body:JSON.stringify({email:state.accounts[0].email,password:state.password})});
  if(response.status!==200){const failure=await response.json();throw new Error('Login returned '+response.status+' '+failure.error);}
  const body=await response.json();assert.equal(body.user.id,state.accounts[0].id);assert.equal('session' in body,false);assert.equal(JSON.stringify(body).includes('password_hash'),false);
  const set=response.headers.get('set-cookie');assert.match(set,/HttpOnly/i);assert.match(set,/Secure/i);assert.match(set,/SameSite=lax/i);const cookie=set.split(';')[0];console.log('PASS Next.js bcrypt login and persistent HttpOnly secure cookie');
  response=await fetch(base+'/api/cloudflare/session',{headers:{cookie}});assert.equal(response.status,200);assert.equal((await response.json()).user.id,state.accounts[0].id);console.log('PASS Next.js cookie session through Cloudflare D1');
  response=await fetch(base+'/api/cloudflare/games',{headers:{cookie}});assert.equal(response.status,200);
  const games=(await response.json()).games;assert.equal(games.length,2);assert.equal(games.some(game=>game.id===state.games[2].id),false);assert.equal(games.some(game=>'invite_code' in game),false);console.log('PASS Next.js public game listing hides private games and invite codes');
  response=await fetch(base+'/api/cloudflare/games/join',{method:'POST',headers:{origin:'https://attacker.invalid',cookie,'content-type':'application/json'},body:'{}'});assert.equal(response.status,403);console.log('PASS cross-origin mutation denied');
  response=await fetch(base+'/api/cloudflare/internal/auth/session',{method:'POST',headers:{origin:base,cookie,'content-type':'application/json'},body:'{}'});assert.equal(response.status,404);console.log('PASS internal service routes are not proxied to browsers');
  response=await fetch(base+'/api/cloudflare/checkout',{method:'POST',headers:{origin:base,cookie,'content-type':'application/json'},body:'{}'});assert.equal(response.status,503);console.log('PASS missing sandbox payment configuration fails closed');
  response=await fetch(base+'/api/cloudflare/google',{redirect:'manual'});assert.equal(response.status,503);assert.equal((await response.json()).error,'GOOGLE_NOT_CONFIGURED');console.log('PASS missing Google provider configuration fails closed');
  response=await fetch(base+'/migration-preview');assert.equal(response.status,200);console.log('PASS preview page renders');
  response=await fetch(base+'/api/cloudflare/logout',{method:'POST',headers:{origin:base,cookie,'content-type':'application/json'},body:'{}'});assert.equal(response.status,200);assert.match(response.headers.get('set-cookie'),/Max-Age=0/i);
  response=await fetch(base+'/api/cloudflare/session',{headers:{cookie}});assert.equal(response.status,401);console.log('PASS Next.js logout revokes D1 session');
  for(const path of ['/api/cloudflare/session','/api/cloudflare/google','/migration-preview']){response=await fetch('http://localhost:4101'+path);assert.equal(response.status,404);}
  console.log('PASS production refuses runtime-preview routes even with the enable flag');
}catch(error){console.error('Next runtime validation failed:',error.message);process.exitCode=1;}
finally{for(const server of servers)server.kill('SIGTERM');}
