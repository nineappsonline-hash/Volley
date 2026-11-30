import test from 'node:test';
import assert from 'node:assert/strict';
import {TestD1,seedAccount} from './helpers/runtime-db.mjs';
import {issueSession} from '../cloudflare/runtime/auth.mjs';
import {requireSession} from '../cloudflare/runtime/security.mjs';
import {updateAccountProfile,profileUpdates,usernameAvailability,accountNotifications,readAccountNotifications,accountAcademy} from '../cloudflare/runtime/account-settings.mjs';
async function setup(db,overrides){const account=await seedAccount(db,overrides);const login=await issueSession(db,{userId:account.id,verifiedHash:account.encrypted_password});return {account,session:await requireSession(db,login.token)};}
test('profile editing persists owned fields and avatar choices with correct JSON types',async()=>{
 const db=new TestD1();try{const {account,session}=await setup(db);const result=await updateAccountProfile(db,session,{name:' Updated name ',username:'my_handle',nickname:'Nickname',community_visible:false,availability_days:[0,2,2,6],interested_sports:['Volleyball'],avatar_id:'char-20',avatar_url:null,avatar_is_custom:true,lat:30,lng:31});
 assert.equal(result.profile.id,account.id);assert.equal(result.profile.name,'Updated name');assert.equal(result.profile.community_visible,false);assert.deepEqual(result.profile.availability_days,[0,2,6]);assert.deepEqual(result.profile.interested_sports,['Volleyball']);assert.equal(result.profile.avatar_id,'char-20');
 }finally{db.close();}
});
test('profile editing rejects privilege changes, other IDs, arbitrary avatar URLs and invalid input',()=>{
 for(const field of ['id','role','academy_id','member_plan','premium_expires_at','is_active','email','guardian_id','constructor','__proto__'])assert.throws(()=>profileUpdates(JSON.parse('{"'+field+'":"attacker"}')),/PROFILE_FIELD_NOT_ALLOWED/);
 for(const updates of [{avatar_url:'https://attacker.invalid/picture'},{avatar_id:'char-21'},{availability_days:[7]},{availability_days:['Monday']},{lat:Infinity},{lng:-181},{username:'InvalidCase'},{phone:'123'},{birth_date:'2025-02-30'}])assert.throws(()=>profileUpdates(updates));
});
test('username collision cannot overwrite either profile or partially apply other fields',async()=>{
 const db=new TestD1();try{const a=await setup(db),b=await setup(db);await updateAccountProfile(db,a.session,{username:'reserved_name'});await updateAccountProfile(db,b.session,{username:'other_name'});
 await assert.rejects(updateAccountProfile(db,b.session,{username:'reserved_name',name:'Should not save'}),/USERNAME_TAKEN/);
 const profile=await db.prepare('SELECT username,name FROM profiles WHERE id=?').bind(b.account.id).first();assert.equal(profile.username,'other_name');assert.equal(profile.name,'Validation player');
 assert.equal((await usernameAvailability(db,b.session,{username:'reserved_name'})).taken,true);assert.equal((await usernameAvailability(db,a.session,{username:'reserved_name'})).taken,false);
 }finally{db.close();}
});
test('revoked and newly banned sessions cannot change a profile',async()=>{
 const db=new TestD1();try{const a=await setup(db);await db.prepare('UPDATE playza_runtime_sessions SET revoked_at=? WHERE token_hash=?').bind(new Date().toISOString(),a.session.hash).run();await assert.rejects(updateAccountProfile(db,a.session,{name:'Denied'}),/NOT_AUTHENTICATED/);
 const b=await setup(db);await db.prepare("UPDATE _playza_auth_users SET record_json=json_set(record_json,'$.banned_until','2099-01-01') WHERE id=?").bind(b.account.id).run();await assert.rejects(updateAccountProfile(db,b.session,{name:'Denied'}),/NOT_AUTHENTICATED/);
 }finally{db.close();}
});
test('notifications and mark-read operations stay scoped to the recipient',async()=>{
 const db=new TestD1();try{const a=await setup(db),b=await setup(db),own=crypto.randomUUID(),other=crypto.randomUUID();
 for(const [id,user,link]of [[own,a.account.id,'/dashboard?focus=game'],[other,b.account.id,'/profile']])await db.prepare("INSERT INTO notifications(id,recipient_id,type,title,link,is_read,created_at) VALUES (?,?,'game_alert','Notification',?,0,'2026-01-01')").bind(id,user,link).run();
 let result=await accountNotifications(db,a.session,{limit:30});assert.equal(result.notifications.length,1);assert.equal(result.notifications[0].id,own);assert.equal(result.notifications[0].is_read,false);assert.equal(JSON.stringify(result).includes(b.account.id),false);
 await readAccountNotifications(db,a.session,{ids:[own,other]});assert.equal((await db.prepare('SELECT is_read FROM notifications WHERE id=?').bind(own).first()).is_read,1);assert.equal((await db.prepare('SELECT is_read FROM notifications WHERE id=?').bind(other).first()).is_read,0);
 await readAccountNotifications(db,a.session,{ids:null});assert.equal((await db.prepare('SELECT is_read FROM notifications WHERE id=?').bind(other).first()).is_read,0);
 await assert.rejects(accountNotifications(db,a.session,{limit:1000}),/INVALID_LIMIT/);await assert.rejects(readAccountNotifications(db,a.session,{ids:['bad-id']}),/INVALID_NOTIFICATIONS/);
 }finally{db.close();}
});
test('notification links cannot send the browser to scripts or another origin',async()=>{
 const db=new TestD1();try{const {account,session}=await setup(db);for(const link of ['javascript:alert(1)','//attacker.invalid','/\\attacker.invalid','/\n/attacker.invalid'])await db.prepare("INSERT INTO notifications(id,recipient_id,type,title,link,is_read,created_at) VALUES (?,?,'game_alert','Notification',?,0,'2026-01-01')").bind(crypto.randomUUID(),account.id,link).run();const result=await accountNotifications(db,session,{});assert.equal(result.notifications.length,4);assert.ok(result.notifications.every(n=>n.link===null));}finally{db.close();}
});
test('academy reads hide manager tokens from members and scope verified managers to their academy',async()=>{
 const db=new TestD1();try{const member=await setup(db),admin=await setup(db,{raw_app_meta_data:{role:'admin'}}),academy=crypto.randomUUID(),other=crypto.randomUUID();
 for(const [id,secret]of [[academy,'own-secret'],[other,'other-secret']])await db.prepare("INSERT INTO academies(id,name,invite_code,calendar_token,is_trial) VALUES (?,'Academy',?,?,1)").bind(id,secret,secret).run();
 for(const id of [member.account.id,admin.account.id])await db.prepare('UPDATE profiles SET academy_id=?,is_active=1 WHERE id=?').bind(academy,id).run();
 let result=await accountAcademy(db,member.session);assert.equal(result.academy.id,academy);assert.equal(result.academy.is_trial,true);assert.equal(result.academy.calendar_token,undefined);assert.equal(result.academy.invite_code,undefined);
 result=await accountAcademy(db,admin.session);assert.equal(result.academy.calendar_token,'own-secret');assert.equal(JSON.stringify(result).includes('other-secret'),false);
 await db.prepare('UPDATE profiles SET is_active=0 WHERE id=?').bind(admin.account.id).run();assert.equal((await accountAcademy(db,admin.session)).academy.calendar_token,undefined);
 }finally{db.close();}
});
test('simultaneous username claims cannot assign the same handle to two accounts',async()=>{
 const db=new TestD1();try{const a=await setup(db),b=await setup(db);const result=await Promise.allSettled([updateAccountProfile(db,a.session,{username:'simultaneous_handle'}),updateAccountProfile(db,b.session,{username:'simultaneous_handle'})]);assert.equal(result.filter(r=>r.status==='fulfilled').length,1);assert.equal(result.filter(r=>r.status==='rejected'&&r.reason.code==='USERNAME_TAKEN').length,1);assert.equal((await db.prepare("SELECT count(*) n FROM profiles WHERE username='simultaneous_handle'").first()).n,1);}finally{db.close();}
});
