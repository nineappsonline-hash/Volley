import {trainingCatalog} from './training-catalog.mjs';
import {ApiError,isPlatformAdmin,uuid} from './security.mjs';
import {presentAcademyMedia} from './public-media.mjs';
const rows=async(db,sql,...args)=>(await db.prepare(sql).bind(...args).all()).results;
export async function academyMember(db,bucket,session,input){
 const owner=session.account.id;
 if(input.action==='training-catalog-admin'){if(!isPlatformAdmin(session.account))throw new ApiError(403,'ADMIN_REQUIRED');return trainingCatalog(db,input,Date.now(),true);}
 if(input.action==='follows'){
  const data=await rows(db,"SELECT f.id,f.member_id,f.academy_id,f.created_at,a.id public_id,a.name,a.slug,a.description,a.cover_url,a.country,a.governorate,a.area FROM academy_follows f LEFT JOIN academies a ON a.id=f.academy_id AND a.is_public=1 WHERE f.member_id=? ORDER BY f.created_at DESC,f.id DESC LIMIT 500",owner);
  const cache=new Map();
  return {rows:await Promise.all(data.map(async({id,member_id,academy_id,created_at,public_id,...a})=>({id,member_id,academy_id,created_at,academy:public_id?await presentAcademyMedia({id:public_id,...a},db,bucket,cache):null})))};
 }
 if(input.action==='follow'||input.action==='unfollow'){
  const id=input.academyId;if(!uuid(id))throw new ApiError(400,'INVALID_ACADEMY');
  if(input.action==='unfollow'){await db.prepare('DELETE FROM academy_follows WHERE member_id=? AND academy_id=?').bind(owner,id).run();return {ok:true};}
  const exists=await db.prepare('SELECT id FROM academies WHERE id=? AND is_public=1').bind(id).first();if(!exists)throw new ApiError(404,'NOT_FOUND');
  await db.prepare("INSERT INTO academy_follows(id,member_id,academy_id,created_at) SELECT ?,?,?,? WHERE EXISTS(SELECT 1 FROM academies WHERE id=? AND is_public=1) AND NOT EXISTS(SELECT 1 FROM academy_follows WHERE member_id=? AND academy_id=?)").bind(crypto.randomUUID(),owner,id,new Date().toISOString(),id,owner,id).run();
  return {ok:true};
 }
 if(input.action==='training-history'){
  const staff=input.admin===true;if(staff&&!isPlatformAdmin(session.account))throw new ApiError(403,'ADMIN_REQUIRED');
  const data=await rows(db,"SELECT id,program_id,member_id,kind,registered_on,expires_on,amount,details,status,hold_until,pay_method,receipt_path,review_note,reviewed_at,created_at FROM academy_training_bookings "+(staff?"":"WHERE member_id=? ")+"ORDER BY created_at DESC,id DESC LIMIT 500",...(staff?[]:[owner]));
  return {rows:data.map(({receipt_path,details,...b})=>{
   let info;try{info=JSON.parse(details)}catch{info=null}
   if(!info||typeof info!=='object'||Array.isArray(info))info={};
   // Existing receipt references remain in D1. Until the native review route
   // validates verified migrated evidence, do not expose an arbitrary object path.
   return {...b,receipt_path:null,receipt_available:!!receipt_path,details:{program:typeof info.program==='string'?info.program:'',academy:typeof info.academy==='string'?info.academy:'',academy_slug:typeof info.academy_slug==='string'?info.academy_slug:'',sport:typeof info.sport==='string'?info.sport:'',playground:typeof info.playground==='string'?info.playground:'',address:typeof info.address==='string'?info.address:null,member:typeof info.member==='string'?info.member:'',sessions:Array.isArray(info.sessions)?info.sessions.filter(s=>s&&typeof s.session_date==='string'&&typeof s.starts_at==='string'&&typeof s.ends_at==='string').map(s=>({session_date:s.session_date,starts_at:s.starts_at,ends_at:s.ends_at,seats_left:Number.isInteger(s.seats_left)?s.seats_left:0})):[]}};
  })};
 }
 throw new ApiError(400,'INVALID_ACTION');
}
export async function academyFollowerCount(db,id){
 if(!uuid(id))throw new ApiError(404,'NOT_FOUND');
 const a=await db.prepare('SELECT id FROM academies WHERE id=? AND is_public=1').bind(id).first();if(!a)throw new ApiError(404,'NOT_FOUND');
 const row=await db.prepare('SELECT count(*) n FROM academy_follows WHERE academy_id=?').bind(id).first();return {count:Number(row.n)};
}
