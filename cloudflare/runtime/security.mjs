import { timingSafeEqual } from 'node:crypto';

export class ApiError extends Error {
  constructor(status, code) { super(code); this.status=status; this.code=code; }
}
export const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
export async function sha256(value) {
  const bytes = typeof value === 'string' ? new TextEncoder().encode(value) : value;
  return Buffer.from(await crypto.subtle.digest('SHA-256',bytes)).toString('hex');
}
export async function secretMatches(provided, expected) {
  if (typeof expected !== 'string' || expected.length < 32) return false;
  const [a,b] = await Promise.all([sha256(provided ?? ''),sha256(expected)]);
  return timingSafeEqual(Buffer.from(a,'hex'),Buffer.from(b,'hex'));
}
export async function boundedBytes(request, maxBytes) {
  if (!request.body) return new Uint8Array();
  const reader=request.body.getReader(), chunks=[]; let size=0;
  try {
    for (;;) {
      const {value,done}=await reader.read(); if(done)break;
      size+=value.length;
      if(size>maxBytes) { await reader.cancel(); throw new ApiError(413,'BODY_TOO_LARGE'); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const result=new Uint8Array(size);let offset=0;
  for(const chunk of chunks){result.set(chunk,offset);offset+=chunk.length;}
  return result;
}
export async function readJson(request,maxBytes=32768) {
  if(!request.headers.get('content-type')?.startsWith('application/json'))throw new ApiError(415,'JSON_REQUIRED');
  let value;
  try { value=JSON.parse(new TextDecoder().decode(await boundedBytes(request,maxBytes))); }
  catch(error){if(error instanceof ApiError)throw error;throw new ApiError(400,'INVALID_JSON');}
  if(!value || Array.isArray(value) || typeof value!=='object')throw new ApiError(400,'INVALID_JSON');
  return value;
}
export function json(body,status=200) {
  return Response.json(body,{status,headers:{'cache-control':'no-store','x-content-type-options':'nosniff','referrer-policy':'no-referrer'}});
}
export function accountAllowed(account,now=Date.now()) {
  return !!account && !account.deleted_at && !account.is_anonymous &&
    (!account.banned_until || Date.parse(account.banned_until)<=now);
}
// The original publication exception also confirms the organizer's attendance,
 // never the underlying payment. Use the same identity in every roster projection.
export const TRUSTED_ACCOUNT_ID='0f83e860-d46d-459b-ae66-5801c38fbc96';
export const TRUSTED_ACCOUNT_EMAIL='zaitandfilter@gmail.com';
export const trustedPublication=account=>accountAllowed(account)&&account.id===TRUSTED_ACCOUNT_ID&&account.email?.toLowerCase()===TRUSTED_ACCOUNT_EMAIL&&!!account.email_confirmed_at;
export const trustedOrganizerAttendanceSQL=(p='p')=>`(${p}.role='organizer' AND ${p}.member_id='${TRUSTED_ACCOUNT_ID}' AND ${p}.sponsor_participant_id IS NULL AND ${p}.is_waitlisted=0 AND ${p}.pay_status IN ('unpaid','pending') AND EXISTS(
 SELECT 1 FROM friendly_games tg JOIN _playza_auth_users tu ON tu.id=tg.creator_id
 WHERE tg.id=${p}.game_id AND tg.creator_id=${p}.member_id AND tg.creation_payment_approved=1 AND tg.status<>'cancelled'
 AND lower(json_extract(tu.record_json,'$.email'))='${TRUSTED_ACCOUNT_EMAIL}' AND json_extract(tu.record_json,'$.email_confirmed_at') IS NOT NULL
 AND json_extract(tu.record_json,'$.deleted_at') IS NULL AND coalesce(json_extract(tu.record_json,'$.is_anonymous'),0)=0
 AND (json_extract(tu.record_json,'$.banned_until') IS NULL OR julianday(json_extract(tu.record_json,'$.banned_until'))<=julianday('now'))))`;
export const confirmedAttendanceSQL=(p='p')=>`(${p}.is_waitlisted=0 AND (${p}.pay_status='approved' OR ${trustedOrganizerAttendanceSQL(p)}))`;
export function publicUser(account) {
  return {id:account.id,email:account.email,email_confirmed_at:account.email_confirmed_at,
    app_metadata:{role:account.raw_app_meta_data?.role,provider:account.raw_app_meta_data?.provider},
    user_metadata:{name:account.raw_user_meta_data?.name,username:account.raw_user_meta_data?.username}};
}
export function isPlatformAdmin(account) {
  return !!account.email_confirmed_at && accountAllowed(account) &&
    ['mo.dowaik@gmail.com','nayra112002@gmail.com'].includes(account.email?.toLowerCase());
}
export async function requireSession(db,token) {
  if(typeof token!=='string'||!/^[0-9a-f]{96}$/.test(token))throw new ApiError(401,'NOT_AUTHENTICATED');
  const hash=await sha256(token);
  const row=await db.prepare(`SELECT u.record_json,s.provider FROM playza_runtime_sessions s JOIN _playza_auth_users u ON u.id=s.user_id WHERE s.token_hash=? AND s.revoked_at IS NULL`).bind(hash).first();
  if(!row)throw new ApiError(401,'NOT_AUTHENTICATED');
  const account=JSON.parse(row.record_json);
  if(!accountAllowed(account))throw new ApiError(403,'ACCOUNT_BLOCKED');
  return {account,hash,provider:row.provider};
}
