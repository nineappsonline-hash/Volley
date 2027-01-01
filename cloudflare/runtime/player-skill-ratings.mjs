import {ApiError,uuid,confirmedAttendanceSQL,isPlatformAdmin} from './security.mjs';
import {cairoStart} from './games.mjs';
import {ownedAvatarPath} from './avatars.mjs';

// Friendly matches have no physical check-in record. Use the confirmed
// roster, excluding guests and refund liabilities.
const validGame=(g='g')=>`${g}.creation_payment_approved=1 AND ${g}.status IN ('open','full','completed')`;
const eligibleSeat=(p='p')=>`${p}.member_id IS NOT NULL AND ${p}.sponsor_participant_id IS NULL
 AND ${confirmedAttendanceSQL(p)}
 AND NOT EXISTS(SELECT 1 FROM playza_wallet_refunds rf WHERE rf.participant_id=${p}.id)
 AND NOT EXISTS(SELECT 1 FROM game_waitlist_refund_records rf WHERE rf.participant_id=${p}.id)
 AND NOT EXISTS(SELECT 1 FROM playza_wallet_cancellation_requests rc WHERE rc.participant_id=${p}.id AND rc.status IN('approved','completed'))`;
const alive=(u)=>`json_extract(${u}.record_json,'$.deleted_at') IS NULL AND coalesce(json_extract(${u}.record_json,'$.is_anonymous'),0)=0
 AND (json_extract(${u}.record_json,'$.banned_until') IS NULL OR julianday(json_extract(${u}.record_json,'$.banned_until'))<=julianday('now'))`;
const latest=(r='r')=>`NOT EXISTS(SELECT 1 FROM playza_player_skill_ratings newer WHERE newer.rater_user_id=${r}.rater_user_id AND newer.target_user_id=${r}.target_user_id AND newer.sport=${r}.sport AND newer.seq>${r}.seq)`;
// The latest event wins even if revoked or invalidated. Never resurrect
// an older rating after a moderator action, cancellation, or refunded seat.
const sourceStillValid=(r='r')=>`EXISTS(SELECT 1 FROM friendly_games vg
 JOIN friendly_game_participants vr ON vr.id=${r}.rater_participant_id AND vr.game_id=vg.id AND vr.member_id=${r}.rater_user_id
 JOIN friendly_game_participants vt ON vt.id=${r}.target_participant_id AND vt.game_id=vg.id AND vt.member_id=${r}.target_user_id
 JOIN _playza_auth_users vu ON vu.id=vr.member_id JOIN _playza_auth_users tu ON tu.id=vt.member_id
 WHERE vg.id=${r}.game_id AND ${validGame('vg')} AND lower(trim(vg.sport))=${r}.sport
 AND vg.game_date=${r}.game_date AND vg.start_time=${r}.start_time AND vg.duration_hours=${r}.duration_hours
 AND ${eligibleSeat('vr')} AND ${eligibleSeat('vt')} AND ${alive('vu')} AND ${alive('tu')})`;
const active=(r='r')=>`${latest(r)} AND NOT EXISTS(SELECT 1 FROM playza_player_skill_revocations rev WHERE rev.rating_id=${r}.id) AND ${sourceStillValid(r)}`;
const liveSession=`EXISTS(SELECT 1 FROM playza_runtime_sessions ss JOIN _playza_auth_users uu ON uu.id=ss.user_id WHERE ss.user_id=? AND ss.token_hash=? AND ss.revoked_at IS NULL AND ${alive('uu')})`;
const sportKey=s=>typeof s==='string'?s.trim().toLowerCase():'';
export function endOfGame(game){
 const duration=game.duration_hours;
 if(typeof duration!=='number'||!Number.isFinite(duration)||duration<=0||duration>24)throw new ApiError(409,'INVALID_GAME_TIME');
 const end=cairoStart(game.game_date,typeof game.start_time==='string'&&game.start_time.length===5?game.start_time+':00':game.start_time)+Math.round(duration*3600000);
 if(!Number.isSafeInteger(end))throw new ApiError(409,'INVALID_GAME_TIME');
 return end;
}
async function context(db,session,gameId,now=Date.now()){
 if(!uuid(gameId))throw new ApiError(400,'INVALID_GAME');
 const uid=session.account.id;
 const row=await db.prepare(`SELECT g.id,g.title,g.sport,g.game_date,g.start_time,g.duration_hours,
  p.id rater_seat,pr.avatar_url,pr.avatar_is_custom FROM friendly_games g
  JOIN friendly_game_participants p ON p.game_id=g.id AND p.member_id=?
  JOIN profiles pr ON pr.id=p.member_id JOIN _playza_auth_users u ON u.id=p.member_id
  WHERE g.id=? AND ${validGame()} AND ${eligibleSeat()} AND ${alive('u')} LIMIT 1`).bind(uid,gameId).first();
 if(!row)throw new ApiError(404,'RATING_GAME_NOT_ELIGIBLE');
 row.sport=sportKey(row.sport);
 if(!row.sport||row.sport.length>60)throw new ApiError(409,'INVALID_GAME');
 row.end=endOfGame(row);
 if(now<row.end)throw new ApiError(409,'RATING_GAME_NOT_ENDED');
 return row;
}
async function nativePhoto(bucket,uid,row){
 if(!bucket||row.avatar_is_custom!==1||!ownedAvatarPath(uid,row.avatar_url))return false;
 // Only objects written by the authenticated native profile photo uploader
 // have server-set ownerId metadata. Migrated/default/remote images fail shut.
 // The user's explicit attestation below is not proof of identity or a face.
 try{
  const object=await bucket.head('avatars/'+row.avatar_url);
  return !!object&&object.customMetadata?.ownerId===uid&&['image/jpeg','image/png','image/webp'].includes(object.httpMetadata?.contentType)&&Number.isFinite(object.size)&&object.size>0&&object.size<=5*1024*1024;
 }catch{return false;}
}
async function prior(db,uid,target,sport){
 return db.prepare(`SELECT r.seq,r.id,r.level,r.game_end_ms,CASE WHEN ${active('r')} THEN 1 ELSE 0 END is_active
 FROM playza_player_skill_ratings r WHERE r.rater_user_id=? AND r.target_user_id=? AND r.sport=? ORDER BY r.seq DESC LIMIT 1`).bind(uid,target,sport).first();
}
async function rateablePlayers(db,uid,c){
 const {results}=await db.prepare(`SELECT p.id,p.player_name,p.member_id,lr.level previous_level,lr.game_end_ms previous_end,
 CASE WHEN lr.id IS NOT NULL AND ${active('lr')} THEN 1 ELSE 0 END previous_active
 FROM friendly_game_participants p JOIN _playza_auth_users u ON u.id=p.member_id
 LEFT JOIN playza_player_skill_ratings lr ON lr.seq=(SELECT q.seq FROM playza_player_skill_ratings q
   WHERE q.rater_user_id=? AND q.target_user_id=p.member_id AND q.sport=? ORDER BY q.seq DESC LIMIT 1)
 WHERE p.game_id=? AND p.member_id<>? AND ${eligibleSeat()} AND ${alive('u')}
 ORDER BY p.player_name,p.id LIMIT 100`).bind(uid,c.sport,c.id,uid).all();
 return results.map(p=>({participantId:p.id,name:p.player_name??'Player',previousLevel:p.previous_active?p.previous_level:null,
   canChange:p.previous_end===null||p.previous_end===undefined||c.end>p.previous_end}));
}
export async function playerSkillRatings(db,bucket,session,input){
 const uid=session.account.id;
 if(input.action==='list'){
  const c=await context(db,session,input.gameId);
  return {photoEligible:await nativePhoto(bucket,uid,c),gameTitle:c.title,players:await rateablePlayers(db,uid,c)};
 }
 if(input.action!=='rate'||!uuid(input.targetParticipantId)||!Number.isInteger(input.level)||input.level<1||input.level>5)throw new ApiError(400,'INVALID_SKILL_RATING');
 const c=await context(db,session,input.gameId);
 if(input.personalPhoto!==true||!await nativePhoto(bucket,uid,c))throw new ApiError(403,'PERSONAL_PHOTO_REQUIRED');
 const target=await db.prepare(`SELECT p.id,p.member_id FROM friendly_game_participants p JOIN _playza_auth_users u ON u.id=p.member_id WHERE p.game_id=? AND p.id=? AND p.member_id<>? AND ${eligibleSeat()} AND ${alive('u')}`).bind(c.id,input.targetParticipantId,uid).first();
 if(!target)throw new ApiError(404,'RATING_PLAYER_NOT_ELIGIBLE');
 const previous=await prior(db,uid,target.member_id,c.sport);
 // An unchanged preference is a no-op even across a later match.
 if(previous?.is_active&&previous.level===input.level)return {changed:false,level:input.level};
 if(previous&&previous.game_end_ms>=c.end)throw new ApiError(409,'RATING_REQUIRES_NEW_MATCH');
 const result=await db.prepare(`INSERT INTO playza_player_skill_ratings(id,game_id,rater_user_id,target_user_id,rater_participant_id,target_participant_id,sport,level,game_date,start_time,duration_hours,game_end_ms,photo_path,created_at)
 SELECT ?,g.id,r.member_id,t.member_id,r.id,t.id,?,?,g.game_date,g.start_time,g.duration_hours,?,?,?
 FROM friendly_games g JOIN friendly_game_participants r ON r.game_id=g.id AND r.id=?
 JOIN friendly_game_participants t ON t.game_id=g.id AND t.id=?
 JOIN profiles pr ON pr.id=r.member_id JOIN _playza_auth_users ru ON ru.id=r.member_id JOIN _playza_auth_users tu ON tu.id=t.member_id
 WHERE g.id=? AND r.member_id=? AND t.member_id=? AND r.member_id<>t.member_id AND ${validGame()}
 AND g.game_date=? AND g.start_time=? AND g.duration_hours=? AND lower(trim(g.sport))=?
 AND ${eligibleSeat('r')} AND ${eligibleSeat('t')} AND ${alive('ru')} AND ${alive('tu')}
 AND pr.avatar_url=? AND pr.avatar_is_custom=1 AND ${liveSession}
 AND NOT EXISTS(SELECT 1 FROM playza_player_skill_ratings newer WHERE newer.rater_user_id=r.member_id AND newer.target_user_id=t.member_id AND newer.sport=? AND newer.seq>?)
 ON CONFLICT(game_id,rater_user_id,target_user_id,sport) DO NOTHING`).bind(crypto.randomUUID(),c.sport,input.level,c.end,c.avatar_url,new Date().toISOString(),c.rater_seat,target.id,c.id,uid,target.member_id,c.game_date,c.start_time,c.duration_hours,c.sport,c.avatar_url,uid,session.hash,c.sport,previous?.seq??0).run();
 if(result.meta.changes!==1){
  const latest=await prior(db,uid,target.member_id,c.sport);
  if(latest?.is_active&&latest.level===input.level)return {changed:false,level:input.level};
  throw new ApiError(409,'RATING_CHANGED');
 }
 return {changed:true,level:input.level};
}

// Only aggregate stars/count are exposed; never voter IDs or photo paths.
export async function skillRollups(db,rows){
 const ids=[...new Set(rows.map(x=>x.member_id).filter(uuid))];
 const map=new Map();
 for(let i=0;i<ids.length;i+=80){
  const batch=ids.slice(i,i+80);
  const {results}=await db.prepare(`SELECT r.target_user_id,r.sport,count(*) rating_count,round(avg(r.level)) rating_level
   FROM playza_player_skill_ratings r WHERE r.target_user_id IN (${batch.map(()=>'?').join(',')}) AND ${active('r')}
   GROUP BY r.target_user_id,r.sport`).bind(...batch).all();
  for(const x of results)map.set(x.target_user_id+'|'+x.sport,{level:Number(x.rating_level),count:Number(x.rating_count)});
 }
 return rows.map(x=>({...x,skill_rating:x.member_id?map.get(x.member_id+'|'+sportKey(x.sport))??null:null}));
}
export async function adminPlayerSkillRatings(db,session,input){
 if(!isPlatformAdmin(session.account))throw new ApiError(403,'ADMIN_REQUIRED');
 if(input.action==='list'){
  const cursor=input.before??Number.MAX_SAFE_INTEGER;
  if(!Number.isSafeInteger(cursor)||cursor<1)throw new ApiError(400,'INVALID_CURSOR');
  const {results}=await db.prepare(`SELECT r.id,r.seq,r.level,r.sport,r.created_at,g.title game_title,r.target_participant_id,
  coalesce(p.nickname,p.name,t.player_name,'Player') player_name,
  rev.revoked_at,rev.reason,CASE WHEN ${active('r')} THEN 1 ELSE 0 END is_active
  FROM playza_player_skill_ratings r LEFT JOIN friendly_games g ON g.id=r.game_id
  LEFT JOIN friendly_game_participants t ON t.id=r.target_participant_id
  LEFT JOIN profiles p ON p.id=r.target_user_id LEFT JOIN playza_player_skill_revocations rev ON rev.rating_id=r.id
  WHERE r.seq<? ORDER BY r.seq DESC LIMIT 51`).bind(cursor).all();
  return {rows:results.slice(0,50).map(({seq,...r})=>r),next:results.length>50?results[49].seq:null};
 }
 if(input.action!=='revoke'||!uuid(input.ratingId)||typeof input.reason!=='string'||input.reason.trim().length<1||input.reason.trim().length>500)throw new ApiError(400,'INVALID_SKILL_REVIEW');
 const uid=session.account.id,reason=input.reason.trim();
 const r=await db.prepare('SELECT id FROM playza_player_skill_ratings WHERE id=?').bind(input.ratingId).first();
 if(!r)throw new ApiError(404,'NOT_FOUND');
 const result=await db.prepare(`INSERT INTO playza_player_skill_revocations(rating_id,revoked_by,reason,revoked_at)
 SELECT id,?,?,? FROM playza_player_skill_ratings WHERE id=? AND ${liveSession}
 AND EXISTS(SELECT 1 FROM _playza_auth_users a WHERE a.id=? AND ${alive('a')} AND lower(json_extract(a.record_json,'$.email')) IN ('mo.dowaik@gmail.com','nayra112002@gmail.com') AND json_extract(a.record_json,'$.email_confirmed_at') IS NOT NULL)
 ON CONFLICT(rating_id) DO NOTHING`).bind(uid,reason,new Date().toISOString(),r.id,uid,session.hash,uid).run();
 if(result.meta.changes===0&&!await db.prepare('SELECT rating_id FROM playza_player_skill_revocations WHERE rating_id=?').bind(r.id).first())throw new ApiError(409,'RATING_CHANGED');
 return {ok:true};
}
