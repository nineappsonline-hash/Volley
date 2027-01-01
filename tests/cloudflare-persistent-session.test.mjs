import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import ts from 'typescript';
import {NextRequest} from 'next/server.js';
import React from 'react';
import worker from '../cloudflare/auth-preview-worker.mjs';
import {TestD1,TestR2,seedAccount,TEST_KEY,PASSWORD} from './helpers/runtime-db.mjs';
import {passwordLogin} from '../src/lib/cloudflare/password-login.mjs';
import * as security from '../cloudflare/runtime/security.mjs';
const require=createRequire(import.meta.url);
const COOKIE='__Host-playza-auth-preview';
const BASE='https://playza.test';
function load(path,mocks){
 const code=ts.transpileModule(readFileSync(new URL('../'+path,import.meta.url),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;
 const exports={};new Function('require','exports',code)(name=>Object.hasOwn(mocks,name)?mocks[name]:require(name),exports);return exports;
}
test('native login and signup issue persistent HttpOnly cookies; reopen root uses verified D1 account; logout and ban deny subsequent access',async()=>{
 const db=new TestD1(),env={PLAYZA_DB:db,PLAYZA_FILES:new TestR2(),RUNTIME_SERVICE_KEY:TEST_KEY};try{
  const acct=await seedAccount(db);
  async function gateway(path,{method='GET',body,token}={}){
   return worker.fetch(new Request('https://worker.invalid'+path,{method,headers:{'x-playza-service-key':TEST_KEY,...(token?{'x-playza-session':token}:{}),...(body?{'content-type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})}),env);
  }
  const server=load('src/lib/cloudflare/server.ts',{'server-only':{},'../../../cloudflare/runtime/security.mjs':security});
  const auth={MIGRATED_AUTH_COOKIE:COOKIE,migratedAuthEnabled:()=>true,migratedAuthFetch:gateway,migratedAuthCall:async(path,body)=>{const response=await gateway(path,{method:'POST',body}),json=await response.json();if(!response.ok)throw new server.RuntimeError(response.status,json.error);return json}};
  const route=load('src/app/api/cloudflare/migrated-auth/route.ts',{'@/lib/cloudflare/password-login.mjs':{passwordLogin},'@/lib/cloudflare/migrated-auth':auth,'@/lib/cloudflare/server':server,'../../../../../cloudflare/runtime/security.mjs':security});
  const req=(path,method='GET',cookie,body)=>new NextRequest(BASE+path,{method,headers:{...(method!=='GET'?{origin:BASE}:{}),...(cookie?{cookie}:{}),...(body?{'content-type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
  const login=await route.POST(req('/api/cloudflare/migrated-auth','POST',undefined,{email:acct.email,password:PASSWORD}));
  assert.equal(login.status,200);const issued=login.cookies.get(COOKIE);assert.equal(issued.httpOnly,true);assert.equal(issued.secure,true);assert.equal(issued.sameSite,'lax');assert.equal(issued.path,'/');assert.equal(issued.maxAge,400*86400);assert.equal(issued.domain,undefined);assert.equal((await login.json()).token,undefined);
  // Browser is closed and reopened: only the persistent cookie survives;
  // no JavaScript/localStorage token, in-memory query state or old supabase value.
  let cookie=JSON.parse(JSON.stringify({name:COOKIE,value:issued.value}));
  let native=true,legacyCalls=0,publicLoads=0;
  const readApplicationSession=load('src/lib/cloudflare/application-session.ts',{'server-only':{},'next/headers':{cookies:()=>({get:name=>name===COOKIE&&cookie?cookie:undefined})},'./migrated-auth':auth,'./server':server}).applicationSession;
  const home=load('src/app/page.tsx',{
   '@/lib/cloudflare/application-mode':{applicationPreviewEnabled:()=>native},'@/lib/cloudflare/application-session':{applicationSession:readApplicationSession},
   '@/lib/landing-content':{LANDING_TITLE:'Playza',landingPageJsonLd:()=>({})},'@/lib/public-games':{getPublicGames:async()=>{publicLoads++;return[]}},
   'next/navigation':{redirect:path=>{throw Error('REDIRECT:'+path)}},'@/components/dashboard/guest-dashboard':{GuestDashboard:()=>null},'@/lib/guest-games':{guestGameCard:()=>({})},'@/components/layout/topbar':{Topbar:()=>null},'@/components/layout/member-bottom-navigation':{MemberBottomNavigation:()=>null},
   '@/lib/supabase/server':{createClient:()=>{legacyCalls++;throw Error('legacy auth must not run')}},
   'next/headers':{cookies:()=>({getAll:()=>[]})},'@/lib/seo':{OG_IMAGE:'/og.png',SITE_URL:BASE,breadcrumbsJsonLd:()=>({}),jsonLdStringify:JSON.stringify,organizationJsonLd:()=>({}),softwareAppJsonLd:()=>({}),websiteJsonLd:()=>({})}
  }).default;
  await assert.rejects(home(),/REDIRECT:\/dashboard/);
  assert.equal(publicLoads,0);assert.equal(legacyCalls,0);
  // Repeat on a fresh browser request: native session still reaches same UID.
  const session=await route.GET(req('/api/cloudflare/migrated-auth','GET',COOKIE+'='+cookie.value));assert.equal(session.status,200);assert.equal((await session.json()).user.id,acct.id);
  // Explicit logout revokes the token server-side AND expires the cookie.
  const logout=await route.DELETE(req('/api/cloudflare/migrated-auth','DELETE',COOKIE+'='+cookie.value));
  assert.equal(logout.status,200);assert.equal(logout.cookies.get(COOKIE).maxAge,0);
  assert.equal((await route.GET(req('/api/cloudflare/migrated-auth','GET',COOKIE+'='+cookie.value))).status,401);
  await home();assert.equal(publicLoads,1);
  // Tampered/unrecognized cookies must not grant access.
  cookie={name:COOKIE,value:'d'.repeat(96)};await home();assert.equal(publicLoads,2);
  const fresh=await route.POST(req('/api/cloudflare/migrated-auth','POST',undefined,{email:acct.email,password:PASSWORD}));cookie={name:COOKIE,value:fresh.cookies.get(COOKIE).value};
  await db.prepare("UPDATE _playza_auth_users SET record_json=json_set(record_json,'$.banned_until','2099-01-01T00:00:00Z') WHERE id=?").bind(acct.id).run();
  await home();assert.equal(publicLoads,3);assert.equal(legacyCalls,0);
  // Registration directly creates an authenticated member session, without email re-login.
  const oldKey=process.env.PLAYZA_MIGRATED_AUTH_SERVICE_KEY;process.env.PLAYZA_MIGRATED_AUTH_SERVICE_KEY=TEST_KEY;
  try{
   const register=load('src/app/api/cloudflare/register/route.ts',{'@/lib/cloudflare/application-mode':{applicationPreviewEnabled:()=>true},'@/lib/cloudflare/migrated-auth':auth,'@/lib/cloudflare/server':server,'@/lib/cloudflare/court-draft':{courtDraft:()=>{throw Error('player signup must not access a court draft')}},'../../../../../cloudflare/runtime/security.mjs':security});
   const signup=await register.POST(req('/api/cloudflare/register','POST',undefined,{name:'QA Returning Player',email:'persistent-signup@example.test',username:'persistentqa',phone:'01012345678',country:'Egypt',gender:'male',birth_date:'2000-01-01',password:'Validation-account-42!'}));
   assert.equal(signup.status,200,await signup.clone().text());const c=signup.cookies.get(COOKIE);assert.equal(c.maxAge,400*86400);assert.equal(c.httpOnly,true);assert.equal(c.secure,true);
   cookie={name:COOKIE,value:c.value};await assert.rejects(home(),/REDIRECT:\/dashboard/);
  }finally{if(oldKey===undefined)delete process.env.PLAYZA_MIGRATED_AUTH_SERVICE_KEY;else process.env.PLAYZA_MIGRATED_AUTH_SERVICE_KEY=oldKey}
 }finally{db.close()}
});
test('shared match joins use the Cloudflare session, not legacy Supabase; guests retain the original sign-in destination',async()=>{
 let isNative=true,user={id:'qa-player'},participants=[],failure=0,redirected=null,payMode=null,payment=false,legacyCalls=0;
 const mocks={
  'react':{...React,useState:initial=>[initial,v=>{if(typeof initial==='string')payMode=v;if(initial===false&&v===true)payment=true;}]},
  'next/navigation':{usePathname:()=>'/games/qa',useSearchParams:()=>new URLSearchParams(),useRouter:()=>({push:x=>redirected=x})},
  '@/lib/analytics/events':{trackBusinessEvent(){}},'@/lib/analytics/registrations':{rememberGameJoin(){}},'sonner':{toast:{error(){}}},
  '@/components/ui/button':{Button:()=>null},'./join-game-dialog':{JoinGameDialog:()=>null},'@/lib/supabase/client':{createClient:()=>{legacyCalls++;throw Error('legacy auth must not run')}},
  '@/lib/auth-redirect':{authLink:(_path,destination)=>'/login?redirectedFrom='+encodeURIComponent(destination)},'@/lib/i18n':{useI18n:()=>({t:k=>k})},'./game-payment-boundary':{GamePaymentBoundary:()=>null},
  '@/lib/cloudflare/application-client':{useCloudflareApplication:()=>isNative,applicationRequest:async(path)=>{if(failure)throw Object.assign(Error('AUTH'),{status:failure});return path.endsWith('migrated-auth')?{user}:{games:[{id:'qa',participants}]}}}
 };
 const {PublicGameJoin}=load('src/components/games/public-game-join.tsx',mocks);
 const oldWindow=globalThis.window;globalThis.window={location:{assign:x=>redirected=x}};
 try{
  function click(){const view=PublicGameJoin({game:{id:'qa',title:'QA game',share_price:100},returnTo:'/games/qa'});view.props.children[0].props.onClick();return new Promise(setImmediate)}
  await click();assert.equal(payMode,'join');assert.equal(redirected,null);
  participants=[{member_id:user.id,pay_status:'unpaid',is_waitlisted:false}];await click();assert.equal(payMode,'pay');
  participants=[{member_id:user.id,pay_status:'approved',is_waitlisted:false}];await click();assert.equal(redirected,'/dashboard/my-games?focus=qa#game-qa');
  redirected=null;failure=401;await click();assert.equal(redirected,'/login?redirectedFrom=%2Fgames%2Fqa');
  redirected=null;failure=503;await click();assert.equal(redirected,null,'transient backend errors must not force a fresh login');assert.equal(legacyCalls,0);
 }finally{if(oldWindow===undefined)delete globalThis.window;else globalThis.window=oldWindow}
});
