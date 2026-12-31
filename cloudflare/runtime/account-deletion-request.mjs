import {ApiError,sha256} from './security.mjs';
// Authenticated request, not an automatic destructive account deletion. The
// platform admin inbox receives one traceable request; financial liabilities
// and legally retained records must be reconciled before processing.
export async function requestAccountDeletion(db,s,input){
 const account=s.account,email=account.email?.toLowerCase().trim();
 if(!email||typeof input.confirmation!=='string'||input.confirmation.trim().toLowerCase()!==email)throw new ApiError(400,'CONFIRM_ACCOUNT_EMAIL');
 const digest=await sha256('playza-account-deletion-request:'+account.id);
 const id=digest.slice(0,8)+'-'+digest.slice(8,12)+'-4'+digest.slice(13,16)+'-a'+digest.slice(17,20)+'-'+digest.slice(20,32);
 const now=new Date().toISOString(),message='Authenticated account deletion request | طلب حذف حساب مؤكد من جلسة المستخدم. Account ID: '+account.id+'. Review and reconcile outstanding bookings, wallet balance, payments and retention before completing. Do not treat this message as completed deletion.';
 // The session and identity are checked in the same atomic SQL request;
 // the idempotent ID is derived from the authenticated actor, never client input.
 await db.prepare(`INSERT INTO contact_messages(id,name,phone,email,message,is_read,created_at)
 SELECT ?,coalesce(p.name,'Playza member'),coalesce(p.phone,''),?,?,0,?
 FROM _playza_auth_users u JOIN playza_runtime_sessions r ON r.user_id=u.id
 LEFT JOIN profiles p ON p.id=u.id
 WHERE u.id=? AND r.token_hash=? AND r.revoked_at IS NULL
 AND json_extract(u.record_json,'$.deleted_at') IS NULL
 AND lower(json_extract(u.record_json,'$.email'))=?
 AND (json_extract(u.record_json,'$.banned_until') IS NULL OR julianday(json_extract(u.record_json,'$.banned_until'))<=julianday('now'))
 AND coalesce(json_extract(u.record_json,'$.is_anonymous'),0)=0
 AND NOT EXISTS(SELECT 1 FROM contact_messages WHERE id=?)`).bind(id,email,message,now,account.id,s.hash,email,id).run();
 const result=await db.prepare('SELECT id,created_at FROM contact_messages WHERE id=? AND email=? AND message=?').bind(id,email,message).first();
 if(!result)throw new ApiError(409,'DELETION_REQUEST_NOT_SAVED');
 return {requestId:result.id,requestedAt:result.created_at,status:'pending_review'};
}
