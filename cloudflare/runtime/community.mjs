import {uuid,ApiError,sha256} from './security.mjs';
import {ownedAvatarPath,readAvatar} from './avatars.mjs';
const visibility="p.community_visible=1 AND p.role='member' AND p.guardian_id IS NULL AND NOT EXISTS(SELECT 1 FROM blocks b WHERE (b.blocker_id=? AND b.blocked_id=p.id) OR (b.blocked_id=? AND b.blocker_id=p.id))";
export async function communityMembers(db,session){
 const owner=session.account.id;
 const data=(await db.prepare(`SELECT p.id,p.name,p.username,COALESCE(NULLIF(trim(p.nickname),''),p.name) display_name,p.bio,a.id academy_id,a.name academy_name,a.area,p.skill_level,p.position,p.availability_days,p.interested_sports,p.avatar_url,p.avatar_id FROM profiles p LEFT JOIN academies a ON a.id=p.academy_id AND a.is_public=1 WHERE ${visibility} ORDER BY p.name,p.id LIMIT 500`).bind(owner,owner).all()).results;
 return {rows:await Promise.all(data.map(async ({avatar_url,...p})=>{
  for(const k of ['availability_days','interested_sports']){try{p[k]=typeof p[k]==='string'?JSON.parse(p[k]):p[k]??[];if(!Array.isArray(p[k]))p[k]=[];}catch{p[k]=[]}}
  // Exact player coordinates are deliberately omitted; community cards use area.
  return {...p,lat:null,lng:null,avatar_url:ownedAvatarPath(p.id,avatar_url)?'/api/cloudflare/community-avatar?id='+p.id+'&v='+(await sha256(avatar_url)).slice(0,24):null};
 }))};
}
export async function readCommunityAvatar(db,bucket,session,input){
 const owner=session.account.id;
 if(!uuid(input.id)||typeof input.v!=='string'||!/^[0-9a-f]{24}$/.test(input.v))throw new ApiError(404,'NOT_FOUND');
 const row=await db.prepare(`SELECT p.id,p.avatar_url FROM profiles p WHERE p.id=? AND ${visibility}`).bind(input.id,owner,owner).first();
 if(!row||!ownedAvatarPath(row.id,row.avatar_url)||(await sha256(row.avatar_url)).slice(0,24)!==input.v)throw new ApiError(404,'NOT_FOUND');
 return readAvatar(bucket,row.id,row.avatar_url);
}
