import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../cloudflare/auth-preview-worker.mjs';
import {TestD1,TestR2,TEST_KEY,seedAccount} from './helpers/runtime-db.mjs';
import {issueSession} from '../cloudflare/runtime/auth.mjs';
test('alert follow preferences are account-scoped, canonical and preserve other profile fields',async()=>{
 const db=new TestD1(),env={PLAYZA_DB:db,PLAYZA_FILES:new TestR2(),RUNTIME_SERVICE_KEY:TEST_KEY};
 try{
 const a=await seedAccount(db),b=await seedAccount(db);
 const session=await issueSession(db,{userId:a.id,verifiedHash:a.encrypted_password});
 await db.prepare("UPDATE profiles SET interested_sports='[\"Football\",\"Tennis\"]',notify_game_alerts=0,bio='unchanged' WHERE id=?").bind(a.id).run();
 const req=(body,token=session.token)=>worker.fetch(new Request('https://test.invalid/account/game-alerts',{method:body?'PATCH':'GET',headers:{'x-playza-service-key':TEST_KEY,'x-playza-session':token,'content-type':'application/json'},...(body?{body:JSON.stringify(body)}:{})}),env);
 const check=async(r,status=200)=>{assert.equal(r.status,status,await r.clone().text());return r.json()};
 assert.deepEqual((await check(await req())).interested_sports,['Football','Tennis']);
 await check(await req({sport:'Football',following:true}),400);
 const res=await check(await req({sport:'beach-volleyball',following:true,userId:b.id}));assert.deepEqual(res.interested_sports,['Football','Tennis','Beach Volleyball']);assert.equal(res.notify_game_alerts,true);
 await check(await req({sport:'Football',following:false}));await check(await req({sport:'Tennis',following:false}));assert.equal((await check(await req({sport:'Beach Volleyball',following:false}))).notify_game_alerts,false);
 assert.equal((await db.prepare('SELECT bio FROM profiles WHERE id=?').bind(a.id).first()).bio,'unchanged');assert.equal((await db.prepare('SELECT interested_sports FROM profiles WHERE id=?').bind(b.id).first()).interested_sports,null);
 await check(await req({sport:'Tennis',following:true},'bad'),401);
 }finally{db.close()}
});
