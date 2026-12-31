import {ApiError,uuid,isPlatformAdmin} from './security.mjs';
import {cairoStart} from './games.mjs';
const fail=(code,status=409)=>{throw new ApiError(status,code)};
const check=(db,sql,...args)=>db.prepare('INSERT OR REPLACE INTO playza_runtime_assert(id,ok) VALUES(1,('+sql+'))').bind(...args);
const live=(db,s,admin=false)=>check(db,`SELECT count(*) FROM playza_runtime_sessions s JOIN _playza_auth_users u ON u.id=s.user_id WHERE s.user_id=? AND s.token_hash=? AND s.revoked_at IS NULL AND json_extract(u.record_json,'$.deleted_at') IS NULL AND (json_extract(u.record_json,'$.banned_until') IS NULL OR julianday(json_extract(u.record_json,'$.banned_until'))<=julianday('now')) AND coalesce(json_extract(u.record_json,'$.is_anonymous'),0)=0${admin?" AND lower(json_extract(u.record_json,'$.email'))=? AND json_extract(u.record_json,'$.email_confirmed_at') IS NOT NULL":''}`,s.account.id,s.hash,...(admin?[s.account.email.toLowerCase()]:[]));
const gameVersion=(db,g,fields)=>check(db,'SELECT count(*) FROM friendly_games WHERE id=? AND '+fields.map(k=>k+' IS ?').join(' AND '),g.id,...fields.map(k=>g[k]));
const seats="(SELECT count(*) FROM friendly_game_participants WHERE game_id=friendly_games.id AND coalesce(is_waitlisted,0)=0)";
const active=g=>['open','full'].includes(g.status)&&g.creation_payment_approved===1;
const randUuid="lower(hex(randomblob(4))||'-'||hex(randomblob(2))||'-4'||substr(hex(randomblob(2)),2)||'-a'||substr(hex(randomblob(2)),2)||'-'||hex(randomblob(6)))";
const jsonArray=field=>`CASE WHEN json_valid(${field}) AND json_type(${field})='array' THEN ${field} ELSE '[]' END`;
export async function matchSettings(db,s,input){
 if(!uuid(input.gameId))fail('INVALID_GAME',400);
 const g=await db.prepare('SELECT * FROM friendly_games WHERE id=?').bind(input.gameId).first(),uid=s.account.id,admin=isPlatformAdmin(s.account),now=new Date().toISOString();
 if(!g)fail('NOT_FOUND',404);
 if(input.action==='reminder'){
  if(typeof input.enabled!=='boolean')fail('INVALID_REMINDER',400);
  try{await db.batch([live(db,s),check(db,'SELECT count(*) FROM friendly_game_participants WHERE game_id=? AND member_id=? AND coalesce(is_waitlisted,0)=0',g.id,uid),db.prepare('UPDATE friendly_game_participants SET kickoff_remind_opt_in=? WHERE game_id=? AND member_id=? AND coalesce(is_waitlisted,0)=0').bind(Number(input.enabled),g.id,uid)])}catch{fail('NOT_FOUND',404)}
  return {ok:true};
 }
 if(g.creator_id!==uid&&!admin)fail('NOT_FOUND',404);
 if(input.action==='visibility'){
  if(typeof input.isPublic!=='boolean')fail('INVALID_VISIBILITY',400);
  const code=g.invite_code??crypto.randomUUID().replaceAll('-','').slice(0,12).toUpperCase();
  try{await db.batch([live(db,s,g.creator_id!==uid),gameVersion(db,g,['creator_id','invite_code']),check(db,'SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM friendly_games WHERE invite_code=? AND id<>?) THEN 1 ELSE 0 END',code,g.id),db.prepare('UPDATE friendly_games SET is_public=?,invite_code=? WHERE id=?').bind(Number(input.isPublic),code,g.id)])}catch{fail('GAME_CHANGED')}
  return {ok:true};
 }
 if(input.action==='capacity'){
  const n=input.maxPlayers;if(!Number.isInteger(n)||n<Math.max(g.min_players??2,2)||n>30)fail('INVALID_CAPACITY',400);
  if(!['open','full'].includes(g.status)||cairoStart(g.game_date,g.start_time)<=Date.now())fail('GAME_NOT_EDITABLE');
  try{await db.batch([live(db,s,g.creator_id!==uid),gameVersion(db,g,['creator_id','status','min_players','max_players','game_date','start_time']),check(db,`SELECT CASE WHEN ${seats}<=? THEN 1 ELSE 0 END FROM friendly_games WHERE id=?`,n,g.id),db.prepare(`UPDATE friendly_games SET max_players=?,status=CASE WHEN ${seats}>=? THEN 'full' ELSE 'open' END WHERE id=?`).bind(n,n,g.id)])}catch{fail('CAPACITY_CONFLICT')}
  return {ok:true};
 }
 if(g.creator_id!==uid)fail('ORGANIZER_REQUIRED',403);
 if(input.action==='score'){
  const a=input.resultA,b=input.resultB;
  if(!Number.isInteger(a)||!Number.isInteger(b)||a<0||b<0||a>9999||b>9999)fail('INVALID_SCORE',400);
  if(g.status==='cancelled'||g.creation_payment_approved!==1||cairoStart(g.game_date,g.start_time)+(g.duration_hours??1)*3600000>Date.now())fail('GAME_NOT_FINISHED');
  if(g.status==='completed'&&g.result_a===a&&g.result_b===b)return {ok:true,replayed:true};
  const message='Final result: '+a+' – '+b,title='Score submitted',body=String(g.title??'Match')+': '+a+' – '+b;
  try{await db.batch([live(db,s),gameVersion(db,g,['creator_id','status','game_date','start_time','duration_hours','result_a','result_b','creation_payment_approved']),
    check(db,"SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM friendly_game_participants WHERE game_id=? AND pay_status='pending') AND NOT EXISTS(SELECT 1 FROM friendly_game_rent_payments WHERE game_id=? AND pay_status='pending') THEN 1 ELSE 0 END",g.id,g.id),
    db.prepare("UPDATE friendly_games SET status='completed',result_a=?,result_b=?,completed_by=?,completed_at=? WHERE id=?").bind(a,b,uid,now,g.id),
    db.prepare("INSERT INTO friendly_game_messages(id,game_id,sender_id,sender_name,sender_username,body,is_pinned,created_at) VALUES(?,?,?,?,?,?,1,?)").bind(crypto.randomUUID(),g.id,uid,g.creator_nickname||g.creator_name||'Organizer',g.creator_username,message,now),
    db.prepare(`INSERT INTO notifications(id,recipient_id,type,title,body,link,is_read,created_at) SELECT ${randUuid},p.member_id,'game_result',?,?,'/community',0,? FROM (SELECT DISTINCT member_id FROM friendly_game_participants WHERE game_id=? AND member_id IS NOT NULL AND coalesce(is_waitlisted,0)=0 AND pay_status='approved') p JOIN _playza_auth_users u ON u.id=p.member_id WHERE json_extract(u.record_json,'$.deleted_at') IS NULL AND coalesce(json_extract(u.record_json,'$.is_anonymous'),0)=0 AND (json_extract(u.record_json,'$.banned_until') IS NULL OR julianday(json_extract(u.record_json,'$.banned_until'))<=julianday('now'))`).bind(title,body,now,g.id)
  ])}catch{fail('SCORE_RECONCILIATION_REQUIRED')}
  return {ok:true};
 }
 if(input.action==='recruit'){
  if(!active(g)||g.status!=='open'||!g.is_public||cairoStart(g.game_date,g.start_time)<=Date.now())fail('PUBLIC_OPEN_GAME_REQUIRED');
  const version=['creator_id','status','game_date','start_time','max_players','sport','skill_level','title','is_public','creation_payment_approved'];
  // No external dispatch here. Create normal in-app notifications only, honoring
  // account opt-in, sport, skill, availability and blocks, with atomic cooldown.
  const selection=`FROM profiles p JOIN _playza_auth_users u ON u.id=p.id WHERE p.id<>? AND p.role='member' AND p.is_active=1 AND p.notify_game_alerts=1
   AND json_extract(u.record_json,'$.deleted_at') IS NULL AND coalesce(json_extract(u.record_json,'$.is_anonymous'),0)=0 AND (json_extract(u.record_json,'$.banned_until') IS NULL OR julianday(json_extract(u.record_json,'$.banned_until'))<=julianday('now'))
   AND EXISTS(SELECT 1 FROM json_each(${jsonArray('p.interested_sports')}) WHERE type='text' AND lower(trim(value))=lower(trim(?)))
   AND (? IS NULL OR p.skill_level IS NULL OR p.skill_level=?)
   AND (json_array_length(${jsonArray('p.availability_days')})=0 OR EXISTS(SELECT 1 FROM json_each(${jsonArray('p.availability_days')}) WHERE value=CAST(strftime('%w',?) AS INTEGER)))
   AND NOT EXISTS(SELECT 1 FROM friendly_game_participants fp WHERE fp.game_id=? AND fp.member_id=p.id)
   AND NOT EXISTS(SELECT 1 FROM blocks b WHERE (b.blocker_id=p.id AND b.blocked_id=?) OR (b.blocked_id=p.id AND b.blocker_id=?))
   ORDER BY p.id LIMIT 100`;
  const args=[uid,g.sport,g.skill_level,g.skill_level,g.game_date,g.id,uid,uid];
  const count=(await db.prepare('SELECT COUNT(*) n FROM friendly_game_participants WHERE game_id=? AND coalesce(is_waitlisted,0)=0').bind(g.id).first()).n;
  const slots=g.max_players-count;if(slots<=0)fail('GAME_FULL');
  const title='We need '+slots+' more player'+(slots===1?'':'s'),body=String(g.title??'Match')+' · '+g.sport+' · '+g.game_date+' '+g.start_time,link='/games/'+g.id;
  const insert=db.prepare(`INSERT INTO notifications(id,recipient_id,type,title,body,link,is_read,created_at) SELECT ${randUuid},p.id,'game_alert',?,?,?,0,? ${selection}`).bind(title,body,link,now,...args);
  const cooldown=db.prepare('INSERT OR REPLACE INTO game_recruitment_alerts(game_id,sent_at) SELECT ?,? WHERE changes()>0').bind(g.id,now);
  try{const out=await db.batch([live(db,s),gameVersion(db,g,version),check(db,"SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM game_recruitment_alerts WHERE game_id=? AND julianday(sent_at)>julianday(?) - 1) THEN 1 ELSE 0 END",g.id,now),check(db,`SELECT CASE WHEN ${seats}=? THEN 1 ELSE 0 END FROM friendly_games WHERE id=?`,count,g.id),insert,cooldown]);return {sent:out[4].meta.changes}}catch{fail('RECRUITMENT_COOLDOWN_OR_GAME_CHANGED')}
 }
 fail('INVALID_ACTION',400);
}
