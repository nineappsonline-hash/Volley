import test from 'node:test';
import assert from 'node:assert/strict';
import {TestD1,seedAccount,seedGame} from './helpers/runtime-db.mjs';
import {issueSession,sessionDetails} from '../cloudflare/runtime/auth.mjs';
import {requireSession} from '../cloudflare/runtime/security.mjs';
import {completeAccountProfile,accountRole,completionInput} from '../cloudflare/runtime/account.mjs';
import {accountGames} from '../cloudflare/runtime/account-games.mjs';
async function setup(db,overrides){const account=await seedAccount(db,overrides);await db.prepare("UPDATE profiles SET role='member' WHERE id=?").bind(account.id).run();const login=await issueSession(db,{userId:account.id,verifiedHash:account.encrypted_password});return {account,session:await requireSession(db,login.token)};}
test('profile completion updates only the authenticated member and ignores privilege claims',async()=>{
 const db=new TestD1();try{const {account,session}=await setup(db),other=await seedAccount(db);
 const result=await completeAccountProfile(db,session,{phone:'+201001234567',gender:'male',birth_date:'2000-04-21',id:other.id,role:'super_admin',academy_id:'attacker',member_plan:'premium'});
 assert.equal(result.profile.id,account.id);assert.equal(result.profile.role,'member');assert.equal(result.profile.academy_id,null);assert.notEqual(result.profile.member_plan,'premium');
 assert.equal((await db.prepare('SELECT phone FROM profiles WHERE id=?').bind(other.id).first()).phone,null);
 }finally{db.close();}
});
test('missing member profiles can be restored but admin accounts and revoked sessions cannot mutate',async()=>{
 const db=new TestD1();try{const {account,session}=await setup(db);await db.prepare('DELETE FROM profiles WHERE id=?').bind(account.id).run();
 const fields={phone:'01001234567',gender:'female',birth_date:'2001-01-01'};const result=await completeAccountProfile(db,session,fields);assert.equal(result.profile.id,account.id);assert.equal(result.profile.role,'member');
 await db.prepare('UPDATE playza_runtime_sessions SET revoked_at=? WHERE token_hash=?').bind(new Date().toISOString(),session.hash).run();
 await assert.rejects(completeAccountProfile(db,session,{...fields,phone:'01009999999'}),/PROFILE_NOT_SAVED/);
 const admin=await setup(db,{raw_app_meta_data:{role:'admin'}});await assert.rejects(completeAccountProfile(db,admin.session,fields),/MEMBER_PROFILE_REQUIRED/);
 }finally{db.close();}
});
test('profile dates and phones are validated; roles use verified account claims',()=>{
 for(const input of [{phone:'x',gender:'male',birth_date:'2000-01-01'},{phone:'01001234567',gender:'other',birth_date:'2000-01-01'},{phone:'01001234567',gender:'male',birth_date:'2001-02-29'}])assert.throws(()=>completionInput(input),/INVALID_PROFILE/);
 assert.equal(accountRole({email:'mo.dowaik@gmail.com',raw_user_meta_data:{role:'super_admin'}}),'member');
 assert.equal(accountRole({email:'mo.dowaik@gmail.com',email_confirmed_at:'2026-01-01'}),'super_admin');
});
test('session profiles normalize SQLite arrays and flags without changing identity',async()=>{
 const db=new TestD1();try{const {account,session}=await setup(db);await db.prepare("UPDATE profiles SET availability_days='[1,3]',interested_sports='[\"Volleyball\"]',community_visible=1 WHERE id=?").bind(account.id).run();const result=await sessionDetails(db,session);assert.deepEqual(result.profile.availability_days,[1,3]);assert.equal(result.profile.community_visible,true);assert.equal(result.profile.is_active,false);assert.equal(result.user.id,account.id);}finally{db.close();}
});
test('game lists hide private games, invites and other players records, and retain own bookings',async()=>{
 const db=new TestD1();try{const {account,session}=await setup(db),other=await seedAccount(db),publicGame=await seedGame(db),privateGame=await seedGame(db,{is_public:0}),hidden=await seedGame(db,{is_public:0});
 for(const [game,member]of [[publicGame,other],[privateGame,account]])await db.prepare("INSERT INTO friendly_game_participants(id,game_id,member_id,pay_status,is_waitlisted,role,player_name) VALUES (?,?,?,'approved',0,'player','Private player name')").bind(crypto.randomUUID(),game.id,member.id).run();
 const result=await accountGames(db,session);assert.deepEqual(new Set(result.games.map(g=>g.id)),new Set([publicGame.id,privateGame.id]));assert.equal(result.games.some(g=>g.id===hidden.id),false);
 assert.equal(result.games.find(g=>g.id===publicGame.id).participants_count,1);assert.equal(result.games.find(g=>g.id===publicGame.id).participants.length,0);assert.equal(result.upcoming.length,1);assert.equal(result.upcoming[0].game.id,privateGame.id);assert.equal(JSON.stringify(result).includes(other.id),false);assert.equal(JSON.stringify(result).includes('PRIVATE42'),false);
 }finally{db.close();}
});
test('academy header context stays within the account academy and ignores editable profile roles',async()=>{
 const {accountContext}=await import('../cloudflare/runtime/account.mjs');
 const db=new TestD1();try{const {account,session}=await setup(db),academyId=crypto.randomUUID(),otherId=crypto.randomUUID();
 await db.prepare("INSERT INTO academies(id,plan,is_trial,calendar_token,invite_code) VALUES (?,'free',1,'private-calendar','private-invite')").bind(academyId).run();
 await db.prepare("UPDATE profiles SET academy_id=?,role='admin',is_active=0 WHERE id=?").bind(academyId,account.id).run();
 await db.prepare('INSERT INTO coaches(id,profile_id,academy_id) VALUES (?,?,?)').bind(crypto.randomUUID(),account.id,otherId).run();
 const result=await accountContext(db,session);assert.equal(result.academy.plan,'free');assert.equal(result.isCoach,false);assert.equal(result.hasAcademyWorkspace,false);assert.equal(JSON.stringify(result).includes('private-'),false);
 }finally{db.close();}
});
test('reserved seats count the unpaid organizer once while preserving confirmed payment and privacy scopes',async()=>{
 const db=new TestD1();try{
 const {account,session}=await setup(db),{account:other,session:otherSession}=await setup(db);
 const draft=await seedGame(db,{creator_id:account.id,creation_payment_approved:0,host_pays:0,max_players:18,is_public:1});
 const id=crypto.randomUUID();
 await db.prepare("INSERT INTO friendly_game_participants(id,game_id,member_id,pay_status,is_waitlisted,role,player_name) VALUES(?,?,?,'unpaid',0,'organizer','QA organizer')").bind(id,draft.id,account.id).run();
 const my=(await accountGames(db,session)).games.find(g=>g.id===draft.id);
 assert.equal(my.participants_count,0);assert.equal(my.reserved_count,1);assert.equal(my.max_players-my.reserved_count,17);assert.equal(my.creation_payment_approved,false);assert.equal(my.confirmed_roster.length,0);
 assert.equal((await accountGames(db,otherSession)).games.some(g=>g.id===draft.id),false);
 const {accountMyGames}=await import('../cloudflare/runtime/account-my-games.mjs');
 assert.equal((await accountMyGames(db,session)).games.find(g=>g.id===draft.id).reserved_count,1);
 const publicGame=await seedGame(db,{creator_id:account.id,max_players:8,host_pays:0});
 const payer=crypto.randomUUID(),guest=crypto.randomUUID(),wait=crypto.randomUUID();
 await db.prepare("INSERT INTO friendly_game_participants(id,game_id,member_id,pay_status,is_waitlisted,role,player_name) VALUES(?,?,?,'pending',0,'player','QA pending')").bind(payer,publicGame.id,other.id).run();
 await db.prepare("INSERT INTO friendly_game_participants(id,game_id,player_name,sponsor_participant_id,pay_status,is_waitlisted,role) VALUES(?,?,?,?,'pending',0,'player')").bind(guest,publicGame.id,'QA guest',payer).run();
 await db.prepare("INSERT INTO friendly_game_participants(id,game_id,member_id,pay_status,is_waitlisted,role,player_name) VALUES(?,?,?,'approved',0,'organizer','QA paid')").bind(crypto.randomUUID(),publicGame.id,account.id).run();
 await db.prepare("INSERT INTO friendly_game_participants(id,game_id,player_name,pay_status,is_waitlisted,role) VALUES(?,?,?,'pending',0,'player')").bind(wait,publicGame.id,'QA waitlist').run();
 await db.prepare('UPDATE friendly_game_participants SET is_waitlisted=1 WHERE id=?').bind(wait).run();
 const pub=(await accountGames(db,session)).games.find(g=>g.id===publicGame.id);
 assert.equal(pub.participants_count,1);assert.equal(pub.reserved_count,3);assert.equal(pub.waitlist_count,1);
 assert.equal(pub.confirmed_roster.length,1);assert.ok(!JSON.stringify(pub).includes('QA pending'));assert.ok(!JSON.stringify(pub).includes('QA guest'));
 assert.equal((await accountMyGames(db,session)).games.find(g=>g.id===publicGame.id).reserved_count,3);
 }finally{db.close();}
});

test('trusted published organizer attendance counts in every roster without approving the payment',async()=>{
 const db=new TestD1();try{
 const trustedId='0f83e860-d46d-459b-ae66-5801c38fbc96';
 const {account:owner,session}=await setup(db,{id:trustedId,email:'zaitandfilter@gmail.com'});
 const {account:other,session:otherSession}=await setup(db,{email:'ordinary@example.test'});
 const admin=await setup(db,{email:'mo.dowaik@gmail.com'});
 const {accountMyGames}=await import('../cloudflare/runtime/account-my-games.mjs');
 const {publicGamesQuery}=await import('../cloudflare/runtime/public-games.mjs');
 const {platformRecords}=await import('../cloudflare/runtime/platform-records.mjs');
 const pub=await seedGame(db,{creator_id:owner.id,host_pays:0,max_players:18});
 const draft=await seedGame(db,{creator_id:owner.id,creation_payment_approved:0});
 const ordinary=await seedGame(db,{creator_id:other.id,host_pays:0});
 const insert=async(g,a,role,status,waitlist=0)=>{const id=crypto.randomUUID();await db.prepare("INSERT INTO friendly_game_participants(id,game_id,member_id,role,player_name,pay_status,is_waitlisted,share_amount) VALUES(?,?,?,?,?,?,?,100)").bind(id,g.id,a.id,role,'QA '+role,status,waitlist).run();return id};
 const pid=await insert(pub,owner,'organizer','unpaid'),pending=await insert(pub,other,'player','unpaid');
 await insert(draft,owner,'organizer','unpaid');
 const otherId=await insert(ordinary,other,'organizer','unpaid');
 const adminData=await platformRecords(db,null,admin.session,{action:'records'});
 assert.equal(adminData.friendly_game_participants.find(p=>p.id===pid).organizer_auto_confirmed,true);
 assert.equal(adminData.friendly_game_participants.find(p=>p.id===otherId).organizer_auto_confirmed,false);
 assert.equal(adminData.friendly_game_participants.find(p=>p.id===pending).organizer_auto_confirmed,false);
 for(const result of [await accountGames(db,session),await accountMyGames(db,session)]){
  const g=result.games.find(g=>g.id===pub.id);assert.equal(g.participants_count,1);assert.equal(g.reserved_count,2);
  const p=g.participants.find(p=>p.id===pid);assert.equal(p.pay_status,'unpaid');assert.equal(p.share_amount,100);assert.equal(p.organizer_auto_confirmed,true);
  assert.equal(result.games.find(g=>g.id===draft.id).participants_count,0);
 }
 const roster=await publicGamesQuery(db,{action:'roster',gameId:pub.id});assert.deepEqual(roster.participants.map(p=>p.id),[pid]);assert.ok(!JSON.stringify(roster).includes(owner.id));
 assert.equal((await publicGamesQuery(db,{action:'detail',gameId:pub.id})).game.joined,1);
 assert.equal((await accountGames(db,otherSession)).games.find(g=>g.id===ordinary.id).participants_count,0);
 assert.equal((await db.prepare('SELECT pay_status,pay_method,share_amount FROM friendly_game_participants WHERE id=?').bind(pid).first()).pay_status,'unpaid');
 assert.equal((await db.prepare('SELECT count(*) n FROM playza_manual_match_payments WHERE game_id=?').bind(pub.id).first()).n,0);
 // A changed or unverified identity immediately loses the special projection.
 await db.prepare("UPDATE _playza_auth_users SET record_json=json_set(record_json,'$.email_confirmed_at',NULL) WHERE id=?").bind(owner.id).run();
 assert.equal((await publicGamesQuery(db,{action:'detail',gameId:pub.id})).game.joined,0);
 assert.equal((await publicGamesQuery(db,{action:'roster',gameId:pub.id})).participants.length,0);
 }finally{db.close()}
});
