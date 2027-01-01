import {privateAcademyAsset} from './academy-media.mjs';
import {ApiError,uuid,isPlatformAdmin,sha256} from './security.mjs';
import {academyPermissionGuard,requireAcademyPermission} from './academy-permissions.mjs';
import {piastres} from './games.mjs';
const fail=(code,status=409)=>{throw new ApiError(status,code)};
const check=(db,sql,...args)=>db.prepare('INSERT OR REPLACE INTO playza_runtime_assert(id,ok) VALUES(1,('+sql+'))').bind(...args);
const fields={name:120,address:300,country:100,governorate:100,area:100,phone:40};
const trim=(v,max,required=false)=>{if(v===null&&!required)return null;if(typeof v!=='string'||v.trim().length>max||(!v.trim()&&required))fail('INVALID_SETTINGS',400);return v.trim()||null};
const record=(x,allow)=>{if(!x||Array.isArray(x)||typeof x!=='object'||Object.keys(x).some(k=>!allow.includes(k)))fail('INVALID_SETTINGS',400);return x};
const branchRef=['academy_leads','academy_member_ledger','academy_training_programs','payments','profiles','support_tickets','training_sessions'].map(t=>`NOT EXISTS(SELECT 1 FROM ${t} WHERE branch_id=?)`).join(' AND ');
const audit=(db,s,a,action,id,details,now)=>db.prepare('INSERT INTO academy_audit_log(academy_id,actor_id,action,entity_id,details,created_at) VALUES(?,?,?,?,?,?)').bind(a,s.account.id,action,id,JSON.stringify(details),now);
const getRows=async(db,sql,...args)=>(await db.prepare(sql).bind(...args).all()).results;
async function scopedAcademy(db,s,id,scope){
 const own=await db.prepare('SELECT academy_id FROM profiles WHERE id=?').bind(s.account.id).first(),a=id??own?.academy_id;
 if(!uuid(a))fail('ACADEMY_PERMISSION_REQUIRED',403);
 await requireAcademyPermission(db,s,a,scope);
 const row=await db.prepare('SELECT * FROM academies WHERE id=?').bind(a).first();if(!row)fail('NOT_FOUND',404);return row;
}
function branchPatch(input,create=false){
 const values=record(input,[...Object.keys(fields),'is_main']),out={};
 for(const [k,v] of Object.entries(values)){if(k==='is_main'){if(typeof v!=='boolean')fail('INVALID_SETTINGS',400);continue}out[k]=trim(v,fields[k],k==='name');}
 if(create&&!out.name)fail('INVALID_SETTINGS',400);
 if(out.phone&&!/^[+\d() .-]{5,40}$/.test(out.phone))fail('INVALID_PHONE',400);
 return out;
}
export async function academySettings(db,s,input){
 if(input.action==='branches'||input.action==='venues'){
  const a=await scopedAcademy(db,s,input.academyId,'read');
  if(input.action==='branches'){const data=await getRows(db,'SELECT id,academy_id,name,address,country,governorate,area,phone,is_main,created_at FROM academy_branches WHERE academy_id=? ORDER BY is_main DESC,created_at,id LIMIT 500',a.id);return {rows:data.map(x=>({...x,is_main:!!x.is_main}))}}
  const data=await getRows(db,'SELECT id,name,address,country,governorate,area FROM venues v WHERE v.academy_id=? OR EXISTS(SELECT 1 FROM academy_venues l WHERE l.venue_id=v.id AND l.academy_id=?) ORDER BY name,id LIMIT 500',a.id,a.id);return {rows:data};
 }
 const a=await scopedAcademy(db,s,input.academyId,'owner'),now=new Date().toISOString(),guard=()=>academyPermissionGuard(db,s,a.id,'owner');
 if(input.action==='save-academy'){
  const allowed=['name','description','address','country','governorate','area','lat','lng','cover_url','logo_url','is_public','slug','session_booking_enabled','platform_fee_percent','monthly_sessions','monthly_price','tryout_price'];
  const u=record(input.updates,allowed),out={};
  for(const [k,v] of Object.entries(u)){
   if(k==='name')out[k]=trim(v,120,true);
   else if(['description','address','country','governorate','area'].includes(k))out[k]=trim(v,k==='description'?3000:k==='address'?300:100);
   else if(k==='slug'){if(v!==null&&(typeof v!=='string'||!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(v)||v.length>100))fail('INVALID_SLUG',400);out[k]=v}
   else if(k==='lat'||k==='lng'){if(v!==null&&(!Number.isFinite(v)||Math.abs(v)>(k==='lat'?90:180)))fail('INVALID_LOCATION',400);out[k]=v}
   else if(k==='cover_url'||k==='logo_url'){if(v===privateAcademyAsset(a.id,k==='cover_url'?'cover':'logo')&&a[k])out[k]=a[k];else{if(v!==null&&v!==a[k])fail('MEDIA_UPLOAD_REQUIRED',400);out[k]=v}}
   else if(k==='is_public'||k==='session_booking_enabled'){if(typeof v!=='boolean')fail('INVALID_SETTINGS',400);out[k]=Number(v)}
   else if(k==='monthly_sessions'){if(v!==null&&(!Number.isInteger(v)||v<1||v>100))fail('INVALID_TRAINING_PRICE',400);out[k]=v}
   else if(k==='platform_fee_percent'){if(!Number.isFinite(v)||v<0||v>100||Math.round(v*100)!==v*100&&Math.abs(Math.round(v*100)-v*100)>1e-6)fail('INVALID_PLATFORM_FEE',400);out[k]=v}
   else {if(v!==null&&(piastres(v)>=10000000000))fail('INVALID_TRAINING_PRICE',400);out[k]=v}
  }
  if(out.is_public===1){const registration=await db.prepare('SELECT status FROM playza_native_academy_registrations WHERE academy_id=?').bind(a.id).first();if(registration&&registration.status!=='approved')fail('ACADEMY_REVIEW_REQUIRED',403);}
  const effective={...a,...out};if((effective.monthly_sessions===null)!==(effective.monthly_price===null))fail('MONTHLY_PRICE_AND_SESSIONS_REQUIRED',400);
  const keys=Object.keys(out).filter(k=>out[k]!==a[k]);if(!keys.length)return {ok:true};
  const steps=[guard(),check(db,'SELECT count(*) FROM academies WHERE id=? AND '+keys.map(k=>k+' IS ?').join(' AND '),a.id,...keys.map(k=>a[k]))];
  if(effective.slug!==null)steps.push(check(db,'SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM academies WHERE slug=? AND id<>?) THEN 1 ELSE 0 END',effective.slug,a.id));
  steps.push(db.prepare('UPDATE academies SET '+keys.map(k=>k+'=?').join(',')+' WHERE id=?').bind(...keys.map(k=>out[k]),a.id),audit(db,s,a.id,'settings_updated',a.id,{fields:keys},now));
  try{await db.batch(steps)}catch{fail('ACADEMY_SETTINGS_CONFLICT')}
  return {ok:true};
 }
 if(input.action==='create-branch'){
  const id=input.requestId;if(!uuid(id))fail('REQUEST_ID_REQUIRED',400);
  const out=branchPatch(input.branch,true),body=JSON.stringify(Object.fromEntries(Object.keys(fields).map(k=>[k,out[k]??null]))),hash=await sha256(body);
  const replay=async()=>db.prepare('SELECT academy_id,input_hash FROM playza_native_branch_requests WHERE request_id=?').bind(id).first();
  const prior=await replay();if(prior){if(prior.academy_id===a.id&&prior.input_hash===hash)return {id,replayed:true};fail('REQUEST_ID_REUSED')}
  try{await db.batch([guard(),db.prepare('INSERT INTO academy_branches(id,academy_id,name,address,country,governorate,area,phone,is_main,created_at) VALUES(?,?,?,?,?,?,?,?,CASE WHEN NOT EXISTS(SELECT 1 FROM academy_branches WHERE academy_id=?) THEN 1 ELSE 0 END,?)').bind(id,a.id,...Object.keys(fields).map(k=>out[k]??null),a.id,now),db.prepare('INSERT INTO playza_native_branch_requests(request_id,academy_id,input_hash) VALUES(?,?,?)').bind(id,a.id,hash),audit(db,s,a.id,'branch_created',id,{},now)])}catch{const prior=await replay();if(prior?.academy_id===a.id&&prior.input_hash===hash)return {id,replayed:true};fail('BRANCH_CONFLICT')}
  return {id};
 }
 const id=input.branchId;if(!uuid(id))fail('INVALID_BRANCH',400);const branch=await db.prepare('SELECT * FROM academy_branches WHERE id=? AND academy_id=?').bind(id,a.id).first();if(!branch)fail('NOT_FOUND',404);
 if(input.action==='update-branch'){
  const out=branchPatch(input.updates),keys=Object.keys(out).filter(k=>out[k]!==branch[k]);if(!keys.length)return {ok:true};
  try{await db.batch([guard(),check(db,'SELECT count(*) FROM academy_branches WHERE id=? AND academy_id=? AND '+keys.map(k=>k+' IS ?').join(' AND '),id,a.id,...keys.map(k=>branch[k])),db.prepare('UPDATE academy_branches SET '+keys.map(k=>k+'=?').join(',')+' WHERE id=? AND academy_id=?').bind(...keys.map(k=>out[k]),id,a.id),audit(db,s,a.id,'branch_updated',id,{fields:keys},now)])}catch{fail('BRANCH_CONFLICT')}
  return {ok:true};
 }
 if(input.action==='delete-branch'){
  try{await db.batch([guard(),check(db,'SELECT count(*) FROM academy_branches WHERE id=? AND academy_id=?',id,a.id),check(db,'SELECT CASE WHEN '+branchRef+' THEN 1 ELSE 0 END',...Array(7).fill(id)),db.prepare('DELETE FROM academy_branches WHERE id=? AND academy_id=?').bind(id,a.id),db.prepare('UPDATE academy_branches SET is_main=1 WHERE id=(SELECT id FROM academy_branches WHERE academy_id=? ORDER BY created_at,id LIMIT 1) AND NOT EXISTS(SELECT 1 FROM academy_branches WHERE academy_id=? AND is_main=1)').bind(a.id,a.id),audit(db,s,a.id,'branch_deleted',id,{},now)])}catch{fail('BRANCH_IN_USE_OR_CHANGED')}
  return {ok:true};
 }
 fail('INVALID_ACTION',400);
}
