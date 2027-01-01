import {confirmedAttendanceSQL} from './security.mjs';
import {createHmac,timingSafeEqual} from 'node:crypto';
import {ApiError,boundedBytes,uuid,sha256} from './security.mjs';

const MAX_BYTES=5*1024*1024;
const PRESET=/^char-(0[1-9]|1\d|20)$/;
const PRIVATE_HEADERS={'cache-control':'private, no-store','x-content-type-options':'nosniff','referrer-policy':'no-referrer','content-security-policy':"default-src 'none'",'content-disposition':'inline'};
const LIVE_SESSION=`EXISTS(SELECT 1 FROM playza_runtime_sessions s JOIN _playza_auth_users u ON u.id=s.user_id
 WHERE s.user_id=? AND s.token_hash=? AND s.revoked_at IS NULL AND json_extract(u.record_json,'$.deleted_at') IS NULL
 AND (json_extract(u.record_json,'$.banned_until') IS NULL OR julianday(json_extract(u.record_json,'$.banned_until'))<=julianday('now')))`;

export function ownedAvatarPath(owner,path){
 // Never accept remote URLs, arbitrary R2 keys or directory traversal. The
 // migrated legacy avatar object layout is avatars/<owner>/<filename>.
 return uuid(owner)&&typeof path==='string'&&path.startsWith(owner+'/')&&/^[A-Za-z0-9_-][A-Za-z0-9._-]{0,180}\.(?:jpg|jpeg|png|webp)$/i.test(path.slice(owner.length+1))&&!path.includes('..');
}
function avatarImageType(bytes){
 if(bytes.length>=3&&bytes[0]===255&&bytes[1]===216&&bytes[2]===255)return ['image/jpeg','jpg'];
 if(bytes.length>=8&&[137,80,78,71,13,10,26,10].every((x,i)=>bytes[i]===x))return ['image/png','png'];
 if(bytes.length>=12&&Buffer.from(bytes.subarray(0,4)).toString()==='RIFF'&&Buffer.from(bytes.subarray(8,12)).toString()==='WEBP')return ['image/webp','webp'];
 throw new ApiError(415,'IMAGE_REQUIRED');
}

export async function uploadOwnAvatar(db,bucket,session,request){
 if(!bucket)throw new ApiError(503,'AVATAR_STORAGE_UNAVAILABLE');
 const owner=session.account.id,previous=await db.prepare('SELECT avatar_url,avatar_id FROM profiles WHERE id=?').bind(owner).first();
 if(!previous)throw new ApiError(409,'COMPLETE_PROFILE');
 const live=await db.prepare(`SELECT 1 ok WHERE ${LIVE_SESSION}`).bind(owner,session.hash).first();
 if(!live)throw new ApiError(401,'NOT_AUTHENTICATED');
 const bytes=await boundedBytes(request,MAX_BYTES),[type,extension]=avatarImageType(bytes);
 if(request.headers.get('content-type')?.split(';')[0].trim()!==type)throw new ApiError(415,'IMAGE_REQUIRED');
 const path=owner+'/'+crypto.randomUUID()+'.'+extension,key='avatars/'+path;
 await bucket.put(key,bytes,{httpMetadata:{contentType:type,cacheControl:'private, no-store'},customMetadata:{ownerId:owner}});
 let updated;
 try{
  // Compare old avatar fields and session in the same UPDATE, so two uploads
  // or a concurrently chosen preset cannot silently overwrite one another.
  const result=await db.prepare(`UPDATE profiles SET avatar_url=?,avatar_is_custom=1 WHERE id=? AND avatar_url IS ? AND avatar_id IS ? AND ${LIVE_SESSION}`)
   .bind(path,owner,previous.avatar_url,previous.avatar_id,owner,session.hash).run();
  updated=result.meta.changes===1;
 }catch(error){await bucket.delete(key).catch(()=>{});throw error;}
 if(!updated){
  await bucket.delete(key).catch(()=>{});
  const stillLive=await db.prepare(`SELECT 1 ok WHERE ${LIVE_SESSION}`).bind(owner,session.hash).first();
  throw new ApiError(stillLive?409:401,stillLive?'AVATAR_CHANGED':'NOT_AUTHENTICATED');
 }
 // Existing migrated avatars stay private, and old signed roster links no
 // longer resolve when the profile changes. Never delete archived files here.
 return {avatar_url:path,avatar_is_custom:true};
}
export async function readAvatar(bucket,owner,path){
 if(!bucket||!ownedAvatarPath(owner,path))throw new ApiError(404,'NOT_FOUND');
 const object=await bucket.get('avatars/'+path);if(!object||typeof object.size==='number'&&object.size>MAX_BYTES)throw new ApiError(404,'NOT_FOUND');
 // A copied legacy object is trusted neither by its extension nor metadata.
 // Check bytes; never serve SVG, HTML, or arbitrary receipt/storage keys.
 const bytes=await boundedBytes(new Response(object.body),MAX_BYTES);
 const [type]=avatarImageType(bytes);
 return new Response(bytes,{headers:{...PRIVATE_HEADERS,'content-type':type}});
}
export async function readOwnAvatar(db,bucket,session,input){
 const row=await db.prepare('SELECT avatar_url FROM profiles WHERE id=?').bind(session.account.id).first();
 // Caller may supply only the currently owned path to change the image src
 // when the profile updates. It never selects the key to retrieve.
 if(!row?.avatar_url||input.path!==row.avatar_url)throw new ApiError(404,'NOT_FOUND');
 return readAvatar(bucket,session.account.id,row.avatar_url);
}
function signature(key,participantId,version,exp){
 return createHmac('sha256',key).update('playza-roster-avatar-v1:'+participantId+':'+version+':'+exp).digest('hex');
}
function sameSignature(a,b){return typeof a==='string'&&/^[0-9a-f]{64}$/.test(a)&&timingSafeEqual(Buffer.from(a,'hex'),Buffer.from(b,'hex'));}
export async function rosterAvatar(row,signingKey){
 const preset=typeof row.avatar_id==='string'&&PRESET.test(row.avatar_id)?row.avatar_id:null;
 // A match roster exposes no profile account ID, object key or invite code.
 if(!ownedAvatarPath(row.member_id,row.avatar_url)||!uuid(row.id)||typeof signingKey!=='string'||signingKey.length<32)return {avatar_url:null,avatar_id:preset};
 const version=(await sha256(row.avatar_url)).slice(0,24),exp=Math.floor(Date.now()/1000)+24*60*60;
 const signed=signature(signingKey,row.id,version,exp);
 return {avatar_url:'/api/cloudflare/roster-avatar?participant='+encodeURIComponent(row.id)+'&v='+version+'&exp='+exp+'&sig='+signed,avatar_id:preset};
}
export async function readRosterAvatar(db,bucket,signingKey,input){
 const id=input.participant,v=input.v,exp=Number(input.exp),sig=input.sig,now=Math.floor(Date.now()/1000);
 if(!uuid(id)||typeof v!=='string'||!/^[0-9a-f]{24}$/.test(v)||!Number.isSafeInteger(exp)||exp<now||exp>now+24*60*60||typeof signingKey!=='string'||signingKey.length<32||!sameSignature(sig,signature(signingKey,id,v,exp)))throw new ApiError(404,'NOT_FOUND');
 const row=await db.prepare(`SELECT gp.member_id,p.avatar_url FROM friendly_game_participants gp JOIN profiles p ON p.id=gp.member_id
 JOIN friendly_games g ON g.id=gp.game_id WHERE gp.id=? AND ${confirmedAttendanceSQL('gp')} AND g.status<>'cancelled' AND g.creation_payment_approved=1 LIMIT 1`).bind(id).first();
 if(!row?.avatar_url||!ownedAvatarPath(row.member_id,row.avatar_url)||(await sha256(row.avatar_url)).slice(0,24)!==v)throw new ApiError(404,'NOT_FOUND');
 return readAvatar(bucket,row.member_id,row.avatar_url);
}
