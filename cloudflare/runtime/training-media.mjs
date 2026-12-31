import {ApiError,boundedBytes,sha256,uuid} from './security.mjs';
import {requireAcademyPermission,academyPermissionGuard} from './academy-permissions.mjs';
const max=50*1024*1024;
function mime(b){
 if(b.length>=3&&b[0]===255&&b[1]===216&&b[2]===255)return ['image/jpeg','image','jpg'];
 if(b.length>=8&&[137,80,78,71,13,10,26,10].every((x,i)=>b[i]===x))return ['image/png','image','png'];
 if(b.length>=12&&Buffer.from(b.subarray(0,4)).toString()==='RIFF'&&Buffer.from(b.subarray(8,12)).toString()==='WEBP')return ['image/webp','image','webp'];
 if(b.length>=12&&Buffer.from(b.subarray(4,8)).toString()==='ftyp')return ['video/mp4','video','mp4'];
 if(b.length>=4&&[0x1a,0x45,0xdf,0xa3].every((x,i)=>b[i]===x))return ['video/webm','video','webm'];
 throw new ApiError(415,'TRAINING_MEDIA_TYPE');
}
export async function uploadTrainingMedia(db,bucket,session,request){
 const academyId=new URL(request.url).searchParams.get('academyId');if(!uuid(academyId)||!bucket)throw new ApiError(404,'NOT_FOUND');await requireAcademyPermission(db,session,academyId,'training');
 const bytes=await boundedBytes(request,max),[type,kind,ext]=mime(bytes);
 if(request.headers.get('content-type')!==type)throw new ApiError(415,'TRAINING_MEDIA_TYPE');
 const id=crypto.randomUUID(),key='training-media-native/'+academyId+'/'+id+'.'+ext;
 await bucket.put(key,bytes,{httpMetadata:{contentType:type,cacheControl:'private, no-store'},customMetadata:{academyId,ownerId:session.account.id}});
 try{await db.batch([academyPermissionGuard(db,session,academyId,'training'),db.prepare('INSERT INTO playza_native_training_media(id,academy_id,owner_id,object_key,kind,content_type,byte_length,sha256,created_at) VALUES(?,?,?,?,?,?,?,?,?)').bind(id,academyId,session.account.id,key,kind,type,bytes.length,await sha256(bytes),new Date().toISOString())])}catch(error){await bucket.delete(key).catch(()=>{});throw new ApiError(409,'TRAINING_MEDIA_NOT_SAVED')}
 return {kind,url:'/api/cloudflare/training-media?id='+id};
}
export async function readTrainingMedia(db,bucket,input,session=null){
 if(!uuid(input.id)||!bucket)throw new ApiError(404,'NOT_FOUND');
 const row=await db.prepare('SELECT * FROM playza_native_training_media WHERE id=?').bind(input.id).first();if(!row)throw new ApiError(404,'NOT_FOUND');
 const url='/api/cloudflare/training-media?id='+row.id;
 const publicRow=await db.prepare("SELECT 1 ok FROM academy_training_programs p JOIN academies a ON a.id=p.academy_id JOIN venues v ON v.id=p.venue_id JOIN json_each(CASE WHEN json_valid(p.media) THEN p.media ELSE '[]' END) m WHERE p.academy_id=? AND p.active=1 AND a.is_public=1 AND v.approval_status='approved' AND json_extract(m.value,'$.url')=? AND json_extract(m.value,'$.kind')=? LIMIT 1").bind(row.academy_id,url,row.kind).first();
 if(!publicRow){if(!session)throw new ApiError(404,'NOT_FOUND');try{await requireAcademyPermission(db,session,row.academy_id,'training')}catch{throw new ApiError(404,'NOT_FOUND')}}
 const info=await bucket.head(row.object_key);if(!info||info.size!==row.byte_length)throw new ApiError(404,'NOT_FOUND');
 let range=null;if(typeof input.range==='string'&&input.range.length){
  const m=input.range.match(/^bytes=(\d+)-(\d*)$/);if(!m)throw new ApiError(416,'INVALID_RANGE');const start=Number(m[1]),end=m[2]?Math.min(Number(m[2]),row.byte_length-1):row.byte_length-1;
  if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||start>end||start>=row.byte_length)throw new ApiError(416,'INVALID_RANGE');range={offset:start,length:end-start+1};
 }
 const object=await bucket.get(row.object_key,range?{range}:undefined);if(!object)throw new ApiError(404,'NOT_FOUND');
 const headers={'content-type':row.content_type,'content-length':String(range?.length??row.byte_length),'accept-ranges':'bytes','cache-control':'private, no-store','x-content-type-options':'nosniff','content-security-policy':"default-src 'none'",'referrer-policy':'no-referrer'};
 if(range)headers['content-range']='bytes '+range.offset+'-'+(range.offset+range.length-1)+'/'+row.byte_length;
 return new Response(object.body,{status:range?206:200,headers});
}
export function publicTrainingMedia(raw){
 let source;try{source=JSON.parse(raw??'[]')}catch{return []}if(!Array.isArray(source))return [];
 return source.filter(m=>m&&((['image','video'].includes(m.kind)&&typeof m.url==='string'&&/^\/api\/cloudflare\/training-media\?id=[a-f0-9-]{36}$/.test(m.url)&&uuid(m.url.slice(-36)))||(m.kind==='youtube'&&/^https:\/\/www\.youtube\.com\/watch\?v=[\w-]{11}$/.test(m.url??'')))).map(({kind,url})=>({kind,url})).slice(0,12);
}
