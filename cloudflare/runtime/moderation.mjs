import {ApiError,isPlatformAdmin,uuid} from './security.mjs';
const publicMember="community_visible=1 AND role='member' AND guardian_id IS NULL";
export async function communityModeration(db,session,input){
 const owner=session.account.id,action=input.action;
 if(action==='blocks'){
  const rows=(await db.prepare(`SELECT b.id,b.blocker_id,b.blocked_id,b.created_at,COALESCE(NULLIF(TRIM(p.nickname),''),p.name,'Member') blocked_name FROM blocks b LEFT JOIN profiles p ON p.id=b.blocked_id WHERE b.blocker_id=? ORDER BY b.created_at DESC,b.id DESC LIMIT 500`).bind(owner).all()).results;
  return {rows};
 }
 if(action==='block'||action==='unblock'){
  const target=input.memberId;if(!uuid(target)||target===owner)throw new ApiError(400,'INVALID_MEMBER');
  if(action==='unblock'){await db.prepare('DELETE FROM blocks WHERE blocker_id=? AND blocked_id=?').bind(owner,target).run();return {ok:true};}
  const exists=await db.prepare(`SELECT 1 ok FROM profiles WHERE id=? AND ${publicMember}`).bind(target).first();
  if(!exists)throw new ApiError(404,'NOT_FOUND');
  await db.prepare(`INSERT INTO blocks(id,blocker_id,blocked_id,created_at) SELECT ?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM blocks WHERE blocker_id=? AND blocked_id=?)`).bind(crypto.randomUUID(),owner,target,new Date().toISOString(),owner,target).run();
  return {ok:true};
 }
 if(action==='file'){
  const {targetType,targetId}=input,reason=typeof input.reason==='string'?input.reason.trim():'';
  if(!uuid(targetId)||!['member','game'].includes(targetType)||!reason||[...reason].length>1000||targetId===owner)throw new ApiError(400,'INVALID_REPORT');
  const visible=targetType==='member'?await db.prepare(`SELECT 1 ok FROM profiles WHERE id=? AND ${publicMember}`).bind(targetId).first():await db.prepare(`SELECT 1 ok FROM friendly_games g WHERE id=? AND ((is_public=1 AND creation_payment_approved=1) OR creator_id=? OR EXISTS(SELECT 1 FROM friendly_game_participants p WHERE p.game_id=g.id AND p.member_id=?))`).bind(targetId,owner,owner).first();
  if(!visible)throw new ApiError(404,'NOT_FOUND');
  const id=crypto.randomUUID(),now=new Date().toISOString(),dayAgo=new Date(Date.now()-86400000).toISOString();
  const result=await db.prepare(`INSERT INTO reports(id,reporter_id,target_type,target_id,reason,status,created_at)
 SELECT ?,?,?,?,?,'open',? WHERE NOT EXISTS(SELECT 1 FROM reports WHERE reporter_id=? AND target_type=? AND target_id=? AND status='open')
 AND (SELECT COUNT(*) FROM reports WHERE reporter_id=? AND created_at>=?)<20`).bind(id,owner,targetType,targetId,reason,now,owner,targetType,targetId,owner,dayAgo).run();
  if(result.meta.changes===1)return {id};
  const prior=await db.prepare("SELECT id,reason FROM reports WHERE reporter_id=? AND target_type=? AND target_id=? AND status='open' LIMIT 1").bind(owner,targetType,targetId).first();
  if(prior?.reason===reason)return {id:prior.id};
  throw new ApiError(prior?409:429,prior?'REPORT_ALREADY_OPEN':'REPORT_RATE_LIMIT');
 }
 if(action==='reports'||action==='resolve'){
  if(!isPlatformAdmin(session.account))throw new ApiError(403,'ADMIN_REQUIRED');
  if(action==='reports')return {rows:(await db.prepare('SELECT id,reporter_id,target_type,target_id,reason,status,created_at FROM reports ORDER BY CASE WHEN status='open' THEN 0 ELSE 1 END,created_at DESC,id DESC LIMIT 200').all()).results};
  if(!uuid(input.reportId)||!['resolved','dismissed'].includes(input.status))throw new ApiError(400,'INVALID_REPORT');
  const result=await db.prepare("UPDATE reports SET status=? WHERE id=? AND status='open'").bind(input.status,input.reportId).run();
  if(result.meta.changes!==1){const prior=await db.prepare('SELECT status FROM reports WHERE id=?').bind(input.reportId).first();if(prior?.status!==input.status)throw new ApiError(409,'REPORT_NOT_OPEN');}
  return {ok:true};
 }
 throw new ApiError(400,'INVALID_ACTION');
}
