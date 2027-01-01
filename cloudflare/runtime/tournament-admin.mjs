import { ApiError,isPlatformAdmin,uuid,sha256 } from './security.mjs';

const fail=(code,status=400)=>{throw new ApiError(status,code)};
const q=(db,sql,...args)=>db.prepare(sql).bind(...args);
const rows=async(db,sql,...args)=>(await q(db,sql,...args).all()).results;
const one=(db,sql,...args)=>q(db,sql,...args).first();
const guard=(db,sql,...args)=>q(db,'INSERT OR REPLACE INTO playza_runtime_assert(id,ok) VALUES(1,('+sql+'))',...args);
const yes=(db,sql,...args)=>guard(db,'SELECT CASE WHEN ('+sql+') THEN 1 ELSE 0 END',...args);
const active="json_extract(u.record_json,'$.deleted_at') IS NULL AND coalesce(json_extract(u.record_json,'$.is_anonymous'),0)=0 AND (json_extract(u.record_json,'$.banned_until') IS NULL OR julianday(json_extract(u.record_json,'$.banned_until'))<=julianday('now'))";
const stamp=()=>new Date().toISOString();
const fields=['name','description','prize','sport_id','start_date','end_date','start_time','end_time','participant_fee','max_participants','venue_id','status','format'];
const matchFields=['round_name','team_a_id','team_b_id','score_a','score_b','match_date','match_time','venue_id','status','notes','goals_a','goals_b','prev_match_a_id','prev_match_b_id','slot'];
const randUuid="lower(hex(randomblob(4))||'-'||hex(randomblob(2))||'-4'||substr(hex(randomblob(2)),2)||'-a'||substr(hex(randomblob(2)),2)||'-'||hex(randomblob(6)))";
const id=(value,nullable=false)=> {if(nullable&&(value===null||value===undefined))return null;if(!uuid(value))fail('INVALID_ID');return value;};
const str=(value,max,nullable=true)=>{if(nullable&&(value==null||value===''))return null;if(typeof value!=='string'||!value.trim()&&!nullable||value.trim().length>max)fail('INVALID_TOURNAMENT_FIELDS');return value.trim()||null};
const date=(value,nullable=false)=>{if(nullable&&value==null)return null;if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value)||!Number.isFinite(Date.parse(value+'T00:00:00Z'))||new Date(value+'T00:00:00Z').toISOString().slice(0,10)!==value||value<'1900-01-01'||value>'9999-12-31')fail('INVALID_TOURNAMENT_DATE');return value};
const time=(v)=>{if(v==null)return null;if(typeof v!=='string'||!/^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(v))fail('INVALID_TOURNAMENT_TIME');return v.length===5?v+':00':v};
const num=(v,min,max,nullable=true)=>{if(nullable&&v==null)return null;if(!Number.isInteger(v)||v<min||v>max)fail('INVALID_TOURNAMENT_NUMBER');return v};
const fee=v=>{if(typeof v!=='number'||!Number.isFinite(v)||v<0||v>1000000||Math.abs(Math.round(v*100)-v*100)>0.00001)fail('INVALID_TOURNAMENT_FEE');return Math.round(v*100)/100};
const listIds=v=>{if(!Array.isArray(v)||v.length===0||v.length>250)fail('INVALID_TOURNAMENT_ROSTER');return [...new Set(v.map(x=>id(x)))]};
const pick=(v,allowed)=>{if(!allowed.includes(v))fail('INVALID_TOURNAMENT_FIELDS');return v};
function sortedObject(v){if(Array.isArray(v))return v.map(sortedObject);if(v&&typeof v==='object')return Object.fromEntries(Object.keys(v).sort().map(k=>[k,sortedObject(v[k])]));return v;}
function queryOrganizer(s,scope){
 const admin=isPlatformAdmin(s.account);
 if(!admin&&(!uuid(scope)||s.account.raw_app_meta_data?.role!=='admin'))fail('TOURNAMENT_ORGANIZER_REQUIRED',403);
 return {
  sql:"SELECT count(*) FROM playza_runtime_sessions ss JOIN _playza_auth_users u ON u.id=ss.user_id WHERE ss.user_id=? AND ss.token_hash=? AND ss.revoked_at IS NULL AND "+active+(admin
   ?" AND lower(json_extract(u.record_json,'$.email'))=? AND json_extract(u.record_json,'$.email_confirmed_at') IS NOT NULL"
   :" AND json_extract(u.record_json,'$.raw_app_meta_data.role')='admin' AND EXISTS (SELECT 1 FROM profiles p JOIN academies a ON a.id=p.academy_id WHERE p.id=u.id AND p.academy_id=? AND p.role='admin' AND p.is_active=1)"),
  args:[s.account.id,s.hash,admin?s.account.email.toLowerCase():scope]
 };
}
async function ownScope(db,s){if(isPlatformAdmin(s.account))return null;return (await one(db,'SELECT academy_id FROM profiles WHERE id=?',s.account.id))?.academy_id??null}
async function requireOrganizer(db,s,scope){
 const g=queryOrganizer(s,scope);const r=await one(db,g.sql.replace('SELECT count(*)','SELECT count(*) n'),...g.args);
 if(Number(r?.n)!==1)fail('TOURNAMENT_ORGANIZER_REQUIRED',403);
 return guard(db,g.sql,...g.args);
}
async function fetchTournament(db,s,tid){
 const t=await one(db,'SELECT * FROM tournaments WHERE id=?',id(tid));if(!t)fail('TOURNAMENT_NOT_FOUND',404);
 await requireOrganizer(db,s,t.academy_id);return t;
}
async function fetchTeam(db,s,teamId){const team=await one(db,'SELECT * FROM tournament_teams WHERE id=?',id(teamId));if(!team)fail('TEAM_NOT_FOUND',404);return {team,t:await fetchTournament(db,s,team.tournament_id)}}
async function fetchMatch(db,s,matchId){const match=await one(db,'SELECT * FROM tournament_matches WHERE id=?',id(matchId));if(!match)fail('MATCH_NOT_FOUND',404);return {match,t:await fetchTournament(db,s,match.tournament_id)}}
function version(db,table,row,keys){return guard(db,'SELECT count(*) FROM '+table+' WHERE id=? AND '+keys.map(k=>k+' IS ?').join(' AND '),row.id,...keys.map(k=>row[k]??null))}
function rosterEditable(db,t){return yes(db,"NOT EXISTS(SELECT 1 FROM tournaments WHERE id=? AND status IN ('completed','canceled')) AND NOT EXISTS(SELECT 1 FROM tournament_matches WHERE tournament_id=? AND status='completed')",t.id,t.id)}
function tournamentData(p){
 if(!p||typeof p!=='object'||Array.isArray(p))fail('INVALID_TOURNAMENT_FIELDS');
 const out={name:str(p.name,150,false),description:str(p.description,4000),prize:str(p.prize,200),sport_id:id(p.sport_id,true),start_date:date(p.start_date),end_date:date(p.end_date,true),start_time:time(p.start_time),end_time:time(p.end_time),participant_fee:fee(p.participant_fee??0),max_participants:num(p.max_participants,1,10000),venue_id:id(p.venue_id,true),status:pick(p.status??'upcoming',['upcoming','in_progress','completed','canceled']),format:pick(p.format??null,[null,'league','knockout'])};
 if(out.end_date&&out.end_date<out.start_date||(!out.end_date||out.end_date===out.start_date)&&out.end_time&&out.start_time&&out.end_time<=out.start_time)fail('INVALID_TOURNAMENT_DATE');
 return out;
}
function refs(db,p,scope){
 const checks=[];
 // The published sport catalog exposes all sport records; accept shared/global
 // names from it rather than leaking unrelated academy data.
 if(p.sport_id)checks.push(guard(db,'SELECT count(*) FROM sports WHERE id=?',p.sport_id));
 if(p.venue_id)checks.push(guard(db,"SELECT count(*) FROM venues WHERE id=? AND approval_status='approved' AND (academy_id IS NULL OR academy_id IS ? OR EXISTS(SELECT 1 FROM academies a WHERE a.id=venues.academy_id AND a.is_public=1))",p.venue_id,scope));
 return checks;
}
function memberScope(admin,scope){const available="p.is_active=1 AND p.role='member' AND NOT EXISTS(SELECT 1 FROM _playza_auth_users u WHERE u.id=p.id AND NOT ("+active+"))";return admin?[available,[]]:[available+" AND p.academy_id=?",[scope]]}
function teamRef(db,t,teamId){return yes(db,'EXISTS(SELECT 1 FROM tournament_teams WHERE id=? AND tournament_id=?) OR EXISTS(SELECT 1 FROM teams WHERE id=? AND academy_id=?)',teamId,t.id,teamId,t.academy_id)}
function snapshotTeamIds(db,tid){return one(db,"SELECT json_group_array(id) ids FROM (SELECT id FROM tournament_teams WHERE tournament_id=? ORDER BY created_at,id)",tid)}
function matchData(p){
 if(!p||typeof p!=='object'||Array.isArray(p))fail('INVALID_TOURNAMENT_FIELDS');
 const out={round_name:str(p.round_name,120,false),team_a_id:id(p.team_a_id,true),team_b_id:id(p.team_b_id,true),score_a:num(p.score_a,0,99999),score_b:num(p.score_b,0,99999),match_date:date(p.match_date,true),match_time:time(p.match_time),venue_id:id(p.venue_id,true),status:pick(p.status??'scheduled',['scheduled','completed','canceled']),notes:str(p.notes,2000)};
 if(out.team_a_id&&out.team_a_id===out.team_b_id||(out.score_a===null)!==(out.score_b===null)||out.status==='completed'&&(!out.team_a_id||!out.team_b_id||out.score_a===null)||out.status!=='completed'&&out.score_a!==null)fail('INVALID_MATCH_RESULT');
 return out;
}

// Pure deterministic topology; IDs are generated before the atomic batch.
// A bye advances only when both feeder outcomes are already decided. A
// scheduled feeder is never mistaken for an empty seat.
export function generateFixtures(format,teamIds,makeId=()=>crypto.randomUUID()){
 if(!['knockout','league'].includes(format)||teamIds.length<2||teamIds.length>64||new Set(teamIds).size!==teamIds.length)fail('INVALID_TOURNAMENT_FIXTURES');
 const result=[];
 if(format==='league'){
  const ring=[...teamIds];if(ring.length%2)ring.push(null);
  for(let r=0;r<ring.length-1;r++){
   for(let i=0;i<ring.length/2;i++){
    const a=ring[i],b=ring[ring.length-i-1];if(a&&b)result.push({id:makeId(),round_name:'Matchday '+(r+1),team_a_id:a,team_b_id:b,prev_match_a_id:null,prev_match_b_id:null,slot:result.length+1,status:'scheduled',notes:null});
   }
   ring.splice(1,0,ring.pop());
  }
  return result;
 }
 const size=2**Math.ceil(Math.log2(teamIds.length));
 let prev=[];
 for(let n=size;n>=2;n/=2){
  const next=[];
  for(let i=0;i<n/2;i++){
   const a=prev.length?prev[i*2]:null,b=prev.length?prev[i*2+1]:null;
   const aTeam=a?(a.status==='canceled'?a.winner:null):teamIds[i*2]??null,bTeam=b?(b.status==='canceled'?b.winner:null):teamIds[i*2+1]??null;
   const settled=(!a||a.status==='canceled')&&(!b||b.status==='canceled');
   const bye=settled&&(!aTeam||!bTeam);
   const row={id:makeId(),round_name:n===2?'Final':n===4?'Semi-final':n===8?'Quarter-final':'Round of '+n,team_a_id:aTeam,team_b_id:bTeam,prev_match_a_id:a?.id??null,prev_match_b_id:b?.id??null,slot:i+1,status:bye?'canceled':'scheduled',notes:bye?'bye':null};
   next.push({...row,winner:bye?(aTeam??bTeam):null});result.push(row);
  }
  prev=next;
 }
 return result;
}
export async function tournamentAdmin(db,s,input){
 const action=input.action,admin=isPlatformAdmin(s.account),scope=await ownScope(db,s);
 // Read APIs can never expose profile contacts or other tenants' roster.
 if(action==='permission'){try{await requireOrganizer(db,s,scope);return {canCreate:true}}catch(e){if(e instanceof ApiError&&e.status===403)return {canCreate:false};throw e}}
 if(action==='list'||action==='academy-teams'){
  await requireOrganizer(db,s,scope);
  if(action==='academy-teams')return {teams:await rows(db,'SELECT id,name,academy_id FROM teams'+(admin?'':' WHERE academy_id=?')+' ORDER BY name,id LIMIT 2000',...(admin?[]:[scope]))};
  const data=await rows(db,`SELECT t.*,CASE WHEN sp.id IS NULL THEN NULL ELSE json_object('id',sp.id,'name',sp.name) END sport_json,
  (SELECT count(*) FROM tournament_participants p WHERE p.tournament_id=t.id) participant_count,
  (SELECT json_group_array(json_object('id',m.id,'tournament_id',m.tournament_id,'round_name',m.round_name,'team_a_id',m.team_a_id,'team_b_id',m.team_b_id,'score_a',m.score_a,'score_b',m.score_b,'goals_a',m.goals_a,'goals_b',m.goals_b,'prev_match_a_id',m.prev_match_a_id,'prev_match_b_id',m.prev_match_b_id,'slot',m.slot,'match_date',m.match_date,'match_time',m.match_time,'venue_id',m.venue_id,'status',m.status,'notes',m.notes,'created_at',m.created_at)) FROM tournament_matches m WHERE m.tournament_id=t.id) matches_json
  FROM tournaments t LEFT JOIN sports sp ON sp.id=t.sport_id`+(admin?'':' WHERE t.academy_id=?')+' ORDER BY t.start_date DESC,t.id LIMIT 500',...(admin?[]:[scope]));
  return {tournaments:data.map(({matches_json,sport_json,...r})=>({...r,sport:sport_json?JSON.parse(sport_json):null,tournament_matches:JSON.parse(matches_json??'[]')}))};
 }
 if(['participants','teams','profiles'].includes(action)){
  const t=await fetchTournament(db,s,input.tournamentId);
  if(action==='profiles'){
   const [where,args]=memberScope(admin,t.academy_id);
   return {profiles:await rows(db,'SELECT p.id,p.name,p.nickname,p.username FROM profiles p WHERE '+where+' ORDER BY p.name,p.id LIMIT 10000',...args)};
  }
  if(action==='participants'){
   const data=await rows(db,"SELECT tp.*,CASE WHEN p.id IS NULL THEN NULL ELSE json_object('id',p.id,'name',p.name,'nickname',p.nickname,'username',p.username) END member_json FROM tournament_participants tp LEFT JOIN profiles p ON p.id=tp.member_id WHERE tp.tournament_id=? ORDER BY tp.added_at,tp.id",t.id);
   return {participants:data.map(({member_json,...p})=>({...p,member:member_json?JSON.parse(member_json):null}))};
  }
  const data=await rows(db,`SELECT tm.*, (SELECT json_group_array(json_object('id',m.id,'participant_id',m.participant_id,'member_id',p.member_id,'display_name',coalesce(nullif(trim(pr.nickname),''),pr.name,'?'))) FROM tournament_team_members m JOIN tournament_participants p ON p.id=m.participant_id AND p.tournament_id=tm.tournament_id LEFT JOIN profiles pr ON pr.id=p.member_id WHERE m.team_id=tm.id) members_json FROM tournament_teams tm WHERE tm.tournament_id=? ORDER BY tm.created_at,tm.id`,t.id);
  return {teams:data.map(({members_json,...r})=>({...r,members:JSON.parse(members_json??'[]')}))};
 }
 if(!['save','delete','add-participants','remove-participant','create-team','rename-team','delete-team','add-team-members','remove-team-member','generate','score','save-match','delete-match'].includes(action))fail('INVALID_TOURNAMENT_ACTION');
 const requestId=id(input.requestId),digest=await sha256(JSON.stringify(sortedObject(input))),now=stamp();
 const prior=await one(db,'SELECT * FROM playza_tournament_requests WHERE actor_id=? AND request_id=?',s.account.id,requestId);
 if(prior){await requireOrganizer(db,s,prior.academy_id);if(prior.request_hash!==digest||prior.action!==action)fail('REQUEST_REPLAY_CONFLICT',409);return JSON.parse(prior.result_json);}
 let t=null,team=null,match=null,participant=null,membership=null,academy=scope;
 if(action==='save'&&input.id){t=await fetchTournament(db,s,input.id);academy=t.academy_id}
 else if(['rename-team','delete-team','add-team-members'].includes(action)){({t,team}=await fetchTeam(db,s,input.teamId));academy=t.academy_id}
 else if(['score','delete-match'].includes(action)||action==='save-match'&&input.id){({t,match}=await fetchMatch(db,s,input.matchId??input.id));academy=t.academy_id;}
 else if(action==='remove-participant'){participant=await one(db,'SELECT * FROM tournament_participants WHERE id=?',id(input.participantId));if(!participant)fail('PARTICIPANT_NOT_FOUND',404);t=await fetchTournament(db,s,participant.tournament_id);academy=t.academy_id;}
 else if(action==='remove-team-member'){membership=await one(db,'SELECT * FROM tournament_team_members WHERE id=?',id(input.membershipId));if(!membership)fail('TEAM_MEMBER_NOT_FOUND',404);({t,team}=await fetchTeam(db,s,membership.team_id));academy=t.academy_id;}
 else if(action!=='save'){t=await fetchTournament(db,s,input.tournamentId);academy=t.academy_id}
 const checks=[await requireOrganizer(db,s,academy)];
 if(t)checks.push(version(db,'tournaments',t,['academy_id','status','format','max_participants']));
 if(team)checks.push(version(db,'tournament_teams',team,['tournament_id','name']));
 if(match)checks.push(version(db,'tournament_matches',match,['tournament_id',...matchFields]));
 const mutations=[];let result={ok:true};
 if(action==='save'){
  const p=tournamentData(input.data);checks.push(...refs(db,p,academy));
  if(t){
   const count=Number((await one(db,'SELECT count(*) n FROM tournament_participants WHERE tournament_id=?',t.id)).n);
   if(p.max_participants!==null&&p.max_participants<count)fail('TOURNAMENT_CAPACITY_BELOW_ROSTER',409);
   if(Number(t.participant_fee??0)!==p.participant_fee&&count>0)fail('TOURNAMENT_FEE_LOCKED',409);
   if(t.format!==p.format)checks.push(yes(db,'NOT EXISTS(SELECT 1 FROM tournament_matches WHERE tournament_id=?)',t.id));
   if(p.max_participants!==null)checks.push(yes(db,'(SELECT count(*) FROM tournament_participants WHERE tournament_id=?)<=?',t.id,p.max_participants));
   // Submitted fees are descriptive, not payment records; a changed fee after
   // enrollment would rewrite the advertised obligation, so reject it.
   if(Number(t.participant_fee??0)!==p.participant_fee)checks.push(yes(db,'NOT EXISTS(SELECT 1 FROM tournament_participants WHERE tournament_id=?)',t.id));
   checks.push(version(db,'tournaments',t,fields));
   mutations.push(q(db,'UPDATE tournaments SET '+fields.map(k=>k+'=?').join(',')+' WHERE id=?',...fields.map(k=>p[k]),t.id));result.id=t.id;
  }else{
   const tid=crypto.randomUUID();result.id=tid;
   mutations.push(q(db,'INSERT INTO tournaments(id,academy_id,created_at,'+fields.join(',')+') VALUES('+Array(fields.length+3).fill('?').join(',')+')',tid,academy,now,...fields.map(k=>p[k])));
   // Source announced every tournament to active platform members. Restrict
   // delivery to live accounts; no contact details or direct external send.
   if(p.status==='upcoming')mutations.push(q(db,`INSERT INTO notifications(id,recipient_id,type,title,body,link,is_read,created_at) SELECT ${randUuid},p.id,'tournament_announced','New tournament announced / بطولة جديدة',?,'/tournaments',0,? FROM profiles p JOIN _playza_auth_users u ON u.id=p.id WHERE p.is_active=1 AND p.role='member' AND ${active}`,(p.name+(p.prize?' · '+p.prize:'')).slice(0,400),now));
  }
 }else if(action==='delete'){
  // Preserve enrolled players, recorded outcomes and any historic liability.
  const history=await one(db,"SELECT (SELECT count(*) FROM tournament_participants WHERE tournament_id=?)+(SELECT count(*) FROM tournament_matches WHERE tournament_id=? AND status='completed') n",t.id,t.id);
  if(history.n>0)fail('TOURNAMENT_HISTORY_PROTECTED',409);
  checks.push(yes(db,"NOT EXISTS(SELECT 1 FROM tournament_participants WHERE tournament_id=?) AND NOT EXISTS(SELECT 1 FROM tournament_matches WHERE tournament_id=? AND status='completed')",t.id,t.id));
  mutations.push(q(db,'DELETE FROM tournament_team_members WHERE team_id IN(SELECT id FROM tournament_teams WHERE tournament_id=?)',t.id),q(db,'DELETE FROM tournament_matches WHERE tournament_id=?',t.id),q(db,'DELETE FROM tournament_teams WHERE tournament_id=?',t.id),q(db,'DELETE FROM tournaments WHERE id=?',t.id));
 }else if(action==='add-participants'){
  const ids=listIds(input.memberIds),data=JSON.stringify(ids),[where,args]=memberScope(admin,academy);
  checks.push(rosterEditable(db,t),yes(db,'(SELECT count(*) FROM profiles p WHERE '+where+' AND p.id IN(SELECT value FROM json_each(?)))=?',...args,data,ids.length));
  if(t.max_participants!=null){
   const cap="(SELECT count(*) FROM tournament_participants WHERE tournament_id=?)+(SELECT count(*) FROM json_each(?) x WHERE NOT EXISTS(SELECT 1 FROM tournament_participants p WHERE p.tournament_id=? AND p.member_id=x.value))";
   if(Number((await one(db,'SELECT '+cap+' n',t.id,data,t.id)).n)>t.max_participants)fail('TOURNAMENT_FULL',409);
   checks.push(yes(db,cap+'<=?',t.id,data,t.id,t.max_participants));
  }
  mutations.push(q(db,`INSERT INTO tournament_participants(id,tournament_id,member_id,added_at) SELECT ${randUuid},?,x.value,? FROM json_each(?) x WHERE NOT EXISTS(SELECT 1 FROM tournament_participants p WHERE p.tournament_id=? AND p.member_id=x.value)`,t.id,now,data,t.id));
 }else if(action==='remove-participant'){
  checks.push(rosterEditable(db,t),version(db,'tournament_participants',participant,['tournament_id','member_id']));
  mutations.push(q(db,'DELETE FROM tournament_team_members WHERE participant_id=?',participant.id),q(db,'DELETE FROM tournament_participants WHERE id=? AND tournament_id=?',participant.id,t.id));
 }else if(action==='create-team'){
  const name=str(input.name,100,false),teamId=crypto.randomUUID();result.id=teamId;
  checks.push(rosterEditable(db,t),yes(db,'NOT EXISTS(SELECT 1 FROM tournament_teams WHERE tournament_id=? AND lower(name)=lower(?))',t.id,name));
  mutations.push(q(db,'INSERT INTO tournament_teams(id,tournament_id,name,created_at) VALUES(?,?,?,?)',teamId,t.id,name,now));
 }else if(action==='rename-team'){
  const name=str(input.name,100,false);checks.push(yes(db,'NOT EXISTS(SELECT 1 FROM tournament_teams WHERE tournament_id=? AND lower(name)=lower(?) AND id<>?)',t.id,name,team.id));mutations.push(q(db,'UPDATE tournament_teams SET name=? WHERE id=? AND tournament_id=?',name,team.id,t.id));
 }else if(action==='delete-team'){
  checks.push(rosterEditable(db,t),yes(db,'NOT EXISTS(SELECT 1 FROM tournament_matches WHERE team_a_id=? OR team_b_id=?)',team.id,team.id));
  mutations.push(q(db,'DELETE FROM tournament_team_members WHERE team_id=?',team.id),q(db,'DELETE FROM tournament_teams WHERE id=? AND tournament_id=?',team.id,t.id));
 }else if(action==='add-team-members'){
  const ids=listIds(input.participantIds),data=JSON.stringify(ids);
  if(await one(db,'SELECT 1 FROM tournament_team_members WHERE participant_id IN(SELECT value FROM json_each(?)) AND team_id<>? LIMIT 1',data,team.id))fail('PARTICIPANT_ALREADY_ASSIGNED',409);
  checks.push(rosterEditable(db,t),yes(db,'(SELECT count(*) FROM tournament_participants WHERE tournament_id=? AND id IN(SELECT value FROM json_each(?)))=?',t.id,data,ids.length),yes(db,'NOT EXISTS(SELECT 1 FROM tournament_team_members WHERE participant_id IN(SELECT value FROM json_each(?)) AND team_id<>?)',data,team.id));
  mutations.push(q(db,`INSERT INTO tournament_team_members(id,team_id,participant_id,created_at) SELECT ${randUuid},?,x.value,? FROM json_each(?) x WHERE NOT EXISTS(SELECT 1 FROM tournament_team_members m WHERE m.participant_id=x.value)`,team.id,now,data));
 }else if(action==='remove-team-member'){
  checks.push(rosterEditable(db,t),version(db,'tournament_team_members',membership,['team_id','participant_id']));
  mutations.push(q(db,'DELETE FROM tournament_team_members WHERE id=? AND team_id=?',membership.id,team.id));
 }else if(action==='generate'){
  const ids=(await snapshotTeamIds(db,t.id))?.ids,teamIds=JSON.parse(ids??'[]'),fixtures=generateFixtures(t.format,teamIds);
  checks.push(rosterEditable(db,t),yes(db,"(SELECT json_group_array(id) FROM (SELECT id FROM tournament_teams WHERE tournament_id=? ORDER BY created_at,id)) IS ?",t.id,ids));
  // Store whole topology as a single bound JSON parameter (D1 100-bind limit).
  mutations.push(q(db,'DELETE FROM tournament_matches WHERE tournament_id=?',t.id),q(db,`INSERT INTO tournament_matches(id,tournament_id,round_name,team_a_id,team_b_id,prev_match_a_id,prev_match_b_id,slot,status,notes,created_at) SELECT json_extract(value,'$.id'),?,json_extract(value,'$.round_name'),json_extract(value,'$.team_a_id'),json_extract(value,'$.team_b_id'),json_extract(value,'$.prev_match_a_id'),json_extract(value,'$.prev_match_b_id'),json_extract(value,'$.slot'),json_extract(value,'$.status'),json_extract(value,'$.notes'),? FROM json_each(?)`,t.id,now,JSON.stringify(fixtures)));
  result.created=fixtures.length;
 }else if(action==='score'){
  const a=num(input.scoreA,0,99999,false),b=num(input.scoreB,0,99999,false),ga=num(input.goalsA??a,0,99999,false),gb=num(input.goalsB??b,0,99999,false);
  if(!match.team_a_id||!match.team_b_id||match.team_a_id===match.team_b_id||!['scheduled','completed'].includes(match.status)||['canceled','completed'].includes(t.status)||t.format==='knockout'&&a===b)fail('INVALID_MATCH_RESULT',409);
  const same=match.status==='completed'&&match.score_a===a&&match.score_b===b&&match.goals_a===ga&&match.goals_b===gb;
  if(t.format==='knockout'&&match.status==='completed'&&!same)fail('KNOCKOUT_RESULT_LOCKED',409);
  checks.push(teamRef(db,t,match.team_a_id),teamRef(db,t,match.team_b_id));
  if(t.format==='knockout'){
   const feeders=await rows(db,'SELECT * FROM tournament_matches WHERE tournament_id=? AND (prev_match_a_id=? OR prev_match_b_id=?)',t.id,match.id,match.id);
   if(feeders.length>1)fail('BRACKET_RECONCILIATION_REQUIRED',409);
   checks.push(yes(db,'(SELECT count(*) FROM tournament_matches WHERE tournament_id=? AND (prev_match_a_id=? OR prev_match_b_id=?))=?',t.id,match.id,match.id,feeders.length));
   if(feeders.length){
    const next=feeders[0],field=next.prev_match_a_id===match.id?'team_a_id':'team_b_id',other=field==='team_a_id'?'team_b_id':'team_a_id',winner=a>b?match.team_a_id:match.team_b_id;
    if(next[field]!==null&&next[field]!==winner||next[other]===winner||!same&&next.status!=='scheduled')fail('BRACKET_RECONCILIATION_REQUIRED',409);
    checks.push(version(db,'tournament_matches',next,['tournament_id',...matchFields]));
    if(!same)mutations.push(q(db,'UPDATE tournament_matches SET '+field+'=? WHERE id=? AND tournament_id=?',winner,next.id,t.id));
   }
  }
  if(!same)mutations.push(q(db,"UPDATE tournament_matches SET score_a=?,score_b=?,goals_a=?,goals_b=?,status='completed' WHERE id=? AND tournament_id=?",a,b,ga,gb,match.id,t.id));
 }else if(action==='save-match'){
  const p=matchData(input.data);if(input.tournamentId!==t.id)fail('TOURNAMENT_SCOPE_MISMATCH',403);
  if(['completed','canceled'].includes(t.status))fail('TOURNAMENT_CLOSED',409);
  checks.push(...refs(db,p,academy));
  for(const teamId of [p.team_a_id,p.team_b_id].filter(Boolean))checks.push(teamRef(db,t,teamId));
  if(t.format==='knockout'&&(p.status==='completed'||p.score_a!==null))fail('USE_TOURNAMENT_SCORE',409);
  const generated=match&&(match.slot!==null||match.prev_match_a_id!==null||match.prev_match_b_id!==null);
  if(generated){
   // The runner owns bracket slots and scores. Manual editor may schedule a
   // generated fixture but may not replace participants/results or cancel it.
   if(p.team_a_id!==match.team_a_id||p.team_b_id!==match.team_b_id||p.status!==match.status||p.score_a!==match.score_a||p.score_b!==match.score_b)fail('FIXTURE_LOCKED',409);
  }else if(match?.status==='completed')fail('RESULT_LOCKED',409);
  else if(t.format==='knockout')checks.push(yes(db,'NOT EXISTS(SELECT 1 FROM tournament_matches WHERE tournament_id=? AND slot IS NOT NULL)',t.id));
  if(p.match_date&&(p.match_date<t.start_date||t.end_date&&p.match_date>t.end_date))fail('INVALID_MATCH_DATE');
  const keys=Object.keys(p);
  if(match){mutations.push(q(db,'UPDATE tournament_matches SET '+keys.map(k=>k+'=?').join(',')+' WHERE id=? AND tournament_id=?',...Object.values(p),match.id,t.id));result.id=match.id}
  else{const mid=crypto.randomUUID();result.id=mid;mutations.push(q(db,'INSERT INTO tournament_matches(id,tournament_id,created_at,'+keys.join(',')+') VALUES('+Array(keys.length+3).fill('?').join(',')+')',mid,t.id,now,...Object.values(p)))}
 }else if(action==='delete-match'){
  checks.push(rosterEditable(db,t),yes(db,'NOT EXISTS(SELECT 1 FROM tournament_matches WHERE prev_match_a_id=? OR prev_match_b_id=?) AND EXISTS(SELECT 1 FROM tournament_matches WHERE id=? AND slot IS NULL AND prev_match_a_id IS NULL AND prev_match_b_id IS NULL AND status<>\'completed\')',match.id,match.id,match.id));
  mutations.push(q(db,'DELETE FROM tournament_matches WHERE id=? AND tournament_id=?',match.id,t.id));
 }
 const record=q(db,'INSERT INTO playza_tournament_requests(actor_id,request_id,academy_id,action,request_hash,result_json,created_at) VALUES(?,?,?,?,?,?,?)',s.account.id,requestId,academy,action,digest,JSON.stringify(result),now);
 try{await db.batch([...checks,record,...mutations]);}
 catch{
  const raced=await one(db,'SELECT * FROM playza_tournament_requests WHERE actor_id=? AND request_id=?',s.account.id,requestId);
  if(raced&&raced.request_hash===digest&&raced.action===action){await requireOrganizer(db,s,raced.academy_id);return JSON.parse(raced.result_json)}
  fail('TOURNAMENT_CONFLICT',409);
 }
 return result;
}
