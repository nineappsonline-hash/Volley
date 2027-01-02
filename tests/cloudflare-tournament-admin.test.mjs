import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {TestD1,TestR2,seedAccount,TEST_KEY} from './helpers/runtime-db.mjs';
import {issueSession} from '../cloudflare/runtime/auth.mjs';
import {generateFixtures} from '../cloudflare/runtime/tournament-admin.mjs';
import worker from '../cloudflare/auth-preview-worker.mjs';
const uuid=()=>crypto.randomUUID();
const prepare=(db,sql,...v)=>db.prepare(sql).bind(...v).run();
const query=(db,sql,...v)=>db.prepare(sql).bind(...v).all().then(x=>x.results);
const details={name:'QA invitation-only tournament',description:'Synthetic QA',prize:'Synthetic trophy',sport_id:null,start_date:'2099-05-03',end_date:'2099-05-04',start_time:'10:00:00',end_time:'20:00:00',participant_fee:100,max_participants:2,venue_id:null,status:'upcoming',format:'knockout'};
function migration(db){for(const f of ['0030_native_push_dispatch.sql','0034_native_tournaments.sql','0043_native_game_announcements.sql'])db.sqlite.exec(readFileSync(new URL('../cloudflare/migrations/'+f,import.meta.url),'utf8'))}
async function setup(db){
 migration(db);
 const [academy,other,sport]=[uuid(),uuid(),uuid()];
 await prepare(db,"INSERT INTO academies(id,name,slug,is_public) VALUES(?,'QA Academy','qa-academy',1)",academy);
 await prepare(db,"INSERT INTO academies(id,name,slug,is_public) VALUES(?,'Other Academy','other-academy',0)",other);
 await prepare(db,"INSERT INTO sports(id,academy_id,name) VALUES(?,?,'Volleyball')",sport,academy);
 const accounts=[];
 for(const args of [
  {role:'admin',academy},
  {role:'admin',academy:other},
  {role:'member',academy},
  {role:'member',academy},
  {role:'member',academy},
  {role:'member',academy:other},
  {role:'member',academy,profileRole:'admin'},
  {role:'member',academy:null,email:'mo.dowaik@gmail.com'}
 ]){
  const account=await seedAccount(db,{raw_app_meta_data:{role:args.role,provider:'email'},...(args.email?{email:args.email}:{})});
  await prepare(db,"UPDATE profiles SET role=?,academy_id=?,is_active=1,name='QA Name',phone='PRIVATE-CONTACT' WHERE id=?",args.profileRole??args.role,args.academy,account.id);
  const session=await issueSession(db,{userId:account.id,verifiedHash:account.encrypted_password});accounts.push({...account,token:session.token});
 }
 const env={PLAYZA_DB:db,PLAYZA_FILES:new TestR2(),RUNTIME_SERVICE_KEY:TEST_KEY};
 const call=(account,input)=>worker.fetch(new Request('https://test.invalid/account/tournaments-admin',{method:'POST',headers:{'x-playza-service-key':TEST_KEY,'content-type':'application/json',...(account?{'x-playza-session':account.token}:{})},body:JSON.stringify(input)}),env);
 const mutate=(account,action,input={})=>call(account,{action,requestId:uuid(),...input});
 const pub=()=>worker.fetch(new Request('https://test.invalid/public/games',{method:'POST',headers:{'x-playza-service-key':TEST_KEY,'content-type':'application/json'},body:JSON.stringify({action:'tournaments'})}),env);
 const ok=async(promise)=>{const r=await promise;assert.equal(r.status,200,await r.clone().text());return r.json()};
 return {accounts,academy,other,sport,call,mutate,ok,pub,env}
}

test('native tournament organizer HTTP: verified authority, exact replay, roster cap, ownership, protected history and no invented payment',async()=>{
 const db=new TestD1();try{
  const {accounts,academy,sport,call,mutate,ok,pub,env}=await setup(db);
  const [host,foreign,member1,member2,member3,outsider,forged,platform]=accounts;
  assert.equal((await call(null,{action:'list'})).status,401);
  assert.equal((await call(member1,{action:'list'})).status,403);
  assert.equal((await call(forged,{action:'list'})).status,403);
  assert.deepEqual(await ok(call(member1,{action:'permission'})),{canCreate:false});
  assert.deepEqual(await ok(call(host,{action:'permission'})),{canCreate:true});
  assert.equal((await mutate(host,'save',{data:{...details,start_date:'2099-02-31'}})).status,400);
  const requestId=uuid(),create={action:'save',requestId,data:{...details,sport_id:sport}};
  assert.equal((await call(member1,create)).status,403);
  const out=await ok(call(host,create)),tid=out.id;
  assert.deepEqual(await ok(call(host,create)),out);
  assert.equal((await call(host,{...create,data:{...create.data,name:'Changed'}})).status,409);
  assert.equal((await query(db,'SELECT count(*) n FROM tournaments'))[0].n,1);
  assert.equal((await query(db,"SELECT count(*) n FROM notifications WHERE type='tournament_published'"))[0].n,8);
  const own=(await ok(call(host,{action:'list'}))).tournaments;
  assert.equal(own[0].academy_id,academy);assert.equal(own[0].participant_fee,100);
  assert.deepEqual((await ok(call(foreign,{action:'list'}))).tournaments,[]);
  assert.equal((await mutate(foreign,'save',{id:tid,data:create.data})).status,403);
  const profileRows=(await ok(call(host,{action:'profiles',tournamentId:tid}))).profiles;
  assert.equal(profileRows.length,3);assert.ok(!JSON.stringify(profileRows).includes('PRIVATE-CONTACT'));
  assert.equal((await call(foreign,{action:'profiles',tournamentId:tid})).status,403);
  assert.equal((await mutate(host,'add-participants',{tournamentId:tid,memberIds:[member1.id,outsider.id]})).status,409);
  assert.equal((await query(db,'SELECT count(*) n FROM tournament_participants'))[0].n,0);
  await ok(mutate(host,'add-participants',{tournamentId:tid,memberIds:[member1.id,member2.id,member1.id]}));
  await ok(mutate(host,'add-participants',{tournamentId:tid,memberIds:[member1.id]}));
  assert.equal((await mutate(host,'add-participants',{tournamentId:tid,memberIds:[member3.id]})).status,409);
  assert.equal((await mutate(host,'save',{id:tid,data:{...create.data,max_participants:1}})).status,409);
  assert.equal((await mutate(host,'save',{id:tid,data:{...create.data,participant_fee:101}})).status,409);
  assert.equal((await mutate(host,'delete',{tournamentId:tid})).status,409);
  const roster=(await ok(call(host,{action:'participants',tournamentId:tid}))).participants;
  assert.equal(roster.length,2);
  assert.ok(!JSON.stringify(roster).includes('PRIVATE-CONTACT'));
  const a=roster.find(p=>p.member_id===member1.id).id,b=roster.find(p=>p.member_id===member2.id).id;
  const teamA=(await ok(mutate(host,'create-team',{tournamentId:tid,name:'Team A'}))).id;
  const teamB=(await ok(mutate(host,'create-team',{tournamentId:tid,name:'Team B'}))).id;
  assert.equal((await mutate(host,'create-team',{tournamentId:tid,name:'team a'})).status,409);
  await ok(mutate(host,'add-team-members',{teamId:teamA,participantIds:[a]}));
  assert.equal((await mutate(host,'add-team-members',{teamId:teamB,participantIds:[a,b]})).status,409);
  await ok(mutate(host,'add-team-members',{teamId:teamB,participantIds:[b]}));
  const teams=(await ok(call(host,{action:'teams',tournamentId:tid}))).teams;
  assert.equal(teams[0].members.length,1);assert.equal(teams[1].members.length,1);
  const gen={action:'generate',requestId:uuid(),tournamentId:tid};
  assert.equal((await ok(call(host,gen))).created,1);
  const first=await query(db,'SELECT * FROM tournament_matches WHERE tournament_id=?',tid);
  assert.deepEqual(await ok(call(host,gen)),{ok:true,created:1});
  assert.deepEqual(await query(db,'SELECT * FROM tournament_matches WHERE tournament_id=?',tid),first);
  assert.equal((await mutate(host,'delete-team',{teamId:teamA})).status,409);
  assert.equal((await mutate(host,'score',{matchId:first[0].id,scoreA:1,scoreB:1})).status,409);
  assert.equal((await mutate(foreign,'score',{matchId:first[0].id,scoreA:2,scoreB:1})).status,403);
  await ok(mutate(host,'score',{matchId:first[0].id,scoreA:2,scoreB:1}));
  assert.equal((await mutate(host,'score',{matchId:first[0].id,scoreA:0,scoreB:1})).status,409);
  assert.equal((await mutate(host,'generate',{tournamentId:tid})).status,409);
  assert.equal((await mutate(host,'remove-participant',{participantId:a})).status,409);
  const history=await worker.fetch(new Request('https://test.invalid/account/my-tournaments',{headers:{'x-playza-service-key':TEST_KEY,'x-playza-session':member1.token}}),env);
  const entries=(await ok(Promise.resolve(history))).entries;
  assert.equal(entries.length,1);assert.equal(entries[0].myTeam.id,teamA);
  assert.equal(entries[0].tournament.tournament_matches[0].score_a,2);
  assert.equal((await query(db,'SELECT count(*) n FROM payments'))[0].n,0);
  const plat=(await ok(mutate(platform,'save',{data:{...details,sport_id:sport,name:'Public platform tournament'}}))).id;
  assert.equal((await ok(call(platform,{action:'list'}))).tournaments.length,2);
  const publicRows=(await ok(pub())).tournaments;
  assert.equal(publicRows.find(r=>r.id===plat).academy,null);
  assert.equal(publicRows.find(r=>r.id===tid).academy.name,'QA Academy');
  await ok(mutate(platform,'delete',{tournamentId:plat}));
  assert.equal((await query(db,'SELECT count(*) n FROM tournaments'))[0].n,1);
 }finally{db.close()}
});

test('league schedules contain every pair once with valid slots; knockout never bypasses a pending feeder',()=>{
 for(const count of [2,3,5,8,17,32,64]){
  const ids=Array.from({length:count},uuid),league=generateFixtures('league',ids);
  assert.equal(league.length,count*(count-1)/2);
  const pairs=league.map(m=>[m.team_a_id,m.team_b_id].sort().join('/'));
  assert.equal(new Set(pairs).size,league.length);
  assert.ok(league.every(m=>m.team_a_id!==m.team_b_id&&m.status==='scheduled'));
  const bracket=generateFixtures('knockout',ids),byId=new Map(bracket.map(x=>[x.id,x]));
  assert.equal(bracket.length,2**Math.ceil(Math.log2(count))-1);
  assert.equal(bracket.filter(m=>m.status==='scheduled').length,count-1);
  for(const m of bracket.filter(m=>m.status==='canceled')){
   assert.ok(![m.prev_match_a_id,m.prev_match_b_id].some(feeder=>byId.get(feeder)?.status==='scheduled'));
  }
 }
});

test('five-team knockout winner progression, league draw/correction, foreign teams, and atomic request-id rollback',async()=>{
 const db=new TestD1();try{
  const {accounts,sport,mutate,call,ok}=await setup(db),[host,foreign]=accounts;
  const {id:tid}=await ok(mutate(host,'save',{data:{...details,sport_id:sport,max_participants:null}}));
  const {id:other}=await ok(mutate(foreign,'save',{data:{...details,sport_id:sport,max_participants:null}}));
  const foreignTeam=(await ok(mutate(foreign,'create-team',{tournamentId:other,name:'Other'}))).id;
  const ids=[];
  for(let i=0;i<5;i++)ids.push((await ok(mutate(host,'create-team',{tournamentId:tid,name:'Team '+i}))).id);
  const requestId=uuid(),invalid={action:'save-match',requestId,tournamentId:tid,data:{round_name:'Manual',team_a_id:ids[0],team_b_id:foreignTeam,status:'scheduled'}};
  assert.equal((await call(host,invalid)).status,409);
  assert.equal((await query(db,'SELECT count(*) n FROM playza_tournament_requests WHERE request_id=?',requestId))[0].n,0);
  assert.equal((await query(db,'SELECT count(*) n FROM tournament_matches'))[0].n,0);
  await ok(mutate(host,'generate',{tournamentId:tid}));
  for(let i=0;i<4;i++){
   const batch=await query(db,"SELECT * FROM tournament_matches WHERE tournament_id=? AND status='scheduled' AND team_a_id IS NOT NULL AND team_b_id IS NOT NULL ORDER BY round_name,slot",tid);
   assert.ok(batch.length>0);
   await ok(mutate(host,'score',{matchId:batch[0].id,scoreA:2,scoreB:0}));
  }
  assert.equal((await query(db,"SELECT count(*) n FROM tournament_matches WHERE tournament_id=? AND status='completed'",tid))[0].n,4);
  assert.equal((await query(db,"SELECT count(*) n FROM tournament_matches WHERE tournament_id=? AND status='scheduled'",tid))[0].n,0);
  assert.equal((await mutate(host,'save',{id:tid,data:{...details,sport_id:sport,format:'league'}})).status,409);
  const leagueId=(await ok(mutate(host,'save',{data:{...details,sport_id:sport,name:'League',format:'league'}}))).id;
  for(let i=0;i<3;i++)await ok(mutate(host,'create-team',{tournamentId:leagueId,name:'League '+i}));
  assert.equal((await ok(mutate(host,'generate',{tournamentId:leagueId}))).created,3);
  const leagueMatches=await query(db,'SELECT * FROM tournament_matches WHERE tournament_id=?',leagueId);
  await ok(mutate(host,'score',{matchId:leagueMatches[0].id,scoreA:2,scoreB:2}));
  await ok(mutate(host,'score',{matchId:leagueMatches[0].id,scoreA:2,scoreB:1}));
  assert.equal((await query(db,'SELECT score_b FROM tournament_matches WHERE id=?',leagueMatches[0].id))[0].score_b,1);
 }finally{db.close()}
});
