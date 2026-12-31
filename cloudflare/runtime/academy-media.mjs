import {ApiError,uuid,sha256,boundedBytes} from './security.mjs';
import {academyPermissionGuard,requireAcademyPermission} from './academy-permissions.mjs';
const MAX=8*1024*1024;
const bad=(code,status=400)=>{throw new ApiError(status,code)};
const key=(academy,slot,id,digest)=>'academy-media-native/'+academy+'/'+slot+'/'+id+'/'+digest;
export const assetReference=(academy,slot,id)=>'native-academy/'+academy+'/'+slot+'/'+id;
export const assetRef=value=>typeof value==='string'?value.match(/^native-academy\/([a-f0-9-]{36})\/(cover|logo|photo)\/([a-f0-9-]{36})$/i)?.slice(1):null;
export const privateAcademyAsset=(academy,slot,photoId)=>'/api/cloudflare/academy-media?'+new URLSearchParams({academyId:academy,slot,...(photoId?{photoId}:{})}).toString();
const mime=b=>b.length>=3&&b[0]===255&&b[1]===216&&b[2]===255?'image/jpeg':b.length>=8&&[137,80,78,71,13,10,26,10].every((x,i)=>b[i]===x)?'image/png':b.length>=12&&Buffer.from(b.subarray(0,4)).toString()==='RIFF'&&Buffer.from(b.subarray(8,12)).toString()==='WEBP'?'image/webp':null;
async function record(db,raw,academy,slot,photoId){
 const ref=assetRef(raw);if(!ref||!uuid(ref[0])||!uuid(ref[2])||ref[0]!==academy||ref[1]!==slot||(slot==='photo'&&ref[2]!==photoId))return null;
 const m=await db.prepare('SELECT * FROM playza_native_academy_media WHERE id=? AND academy_id=? AND slot=?').bind(ref[2],academy,slot).first();
 if(!m||! /^[0-9a-f]{64}$/.test(m.sha256)||m.object_key!==key(academy,slot,m.id,m.sha256)||!Number.isSafeInteger(m.byte_length)||m.byte_length<=0||m.byte_length>MAX)return null;
 return m;
}
export async function nativeAcademyAssetExists(db,bucket,raw,academy,slot,photoId){
 try{const m=await record(db,raw,academy,slot,photoId);if(!m)return false;const o=typeof bucket.head==='function'?await bucket.head(m.object_key):await bucket.get(m.object_key);return !!o&&!(typeof o.size==='number'&&o.size!==m.byte_length)}catch{return false}
}
export async function readNativeAcademyAsset(db,bucket,raw,academy,slot,photoId){
 if(!bucket)bad('NOT_FOUND',404);const m=await record(db,raw,academy,slot,photoId);if(!m)bad('NOT_FOUND',404);
 const o=await bucket.get(m.object_key);if(!o)bad('NOT_FOUND',404);const bytes=await boundedBytes(new Response(o.body),MAX);
 if(bytes.length!==m.byte_length||mime(bytes)!==m.content_type||await sha256(bytes)!==m.sha256)bad('NOT_FOUND',404);
 return new Response(bytes,{headers:{'content-type':m.content_type,'cache-control':'private, no-store','x-content-type-options':'nosniff','content-security-policy':"default-src 'none'",'referrer-policy':'no-referrer'}});
}
async function target(db,academy,slot,photoId){
 if(!uuid(academy)||!['logo','cover','photo'].includes(slot))bad('INVALID_MEDIA');
 const a=await db.prepare('SELECT id,cover_url,logo_url FROM academies WHERE id=?').bind(academy).first();if(!a)bad('NOT_FOUND',404);
 if(slot!=='photo')return a[slot+'_url'];
 if(!uuid(photoId))bad('INVALID_MEDIA');
 return (await db.prepare('SELECT photo_url FROM academy_photos WHERE id=? AND academy_id=?').bind(photoId,academy).first())?.photo_url??null;
}
export async function academyAssetAction(db,bucket,s,input,readLegacy){
 let academy=input.academyId;const slot=input.slot,photoId=input.photoId;
 if(input.action==='delete-photo'&&!academy&&uuid(photoId))academy=(await db.prepare('SELECT academy_id FROM academy_photos WHERE id=?').bind(photoId).first())?.academy_id;
 const readPermission=async()=>{const own=await db.prepare('SELECT academy_id,is_active FROM profiles WHERE id=?').bind(s.account.id).first();if(own?.academy_id!==academy||!own?.is_active)await requireAcademyPermission(db,s,academy,'read');};
 if(input.action==='gallery'){await readPermission();const {results}=await db.prepare('SELECT id,academy_id,caption,uploaded_by,created_at FROM academy_photos WHERE academy_id=? ORDER BY created_at,id LIMIT 500').bind(academy).all();return {rows:results.map(p=>({...p,photo_url:privateAcademyAsset(academy,'photo',p.id)}))}}
 if(input.action==='delete-photo'){
  await requireAcademyPermission(db,s,academy,'owner');if(!uuid(photoId))bad('INVALID_MEDIA');const raw=await target(db,academy,'photo',photoId);if(!raw)bad('NOT_FOUND',404);
  await db.batch([academyPermissionGuard(db,s,academy,'owner'),db.prepare('DELETE FROM academy_photos WHERE id=? AND academy_id=? AND photo_url=?').bind(photoId,academy,raw)]);return {ok:true};
 }
 if(input.action!=='read')bad('INVALID_ACTION');
 await readPermission();const raw=await target(db,academy,slot,photoId);
 if(assetRef(raw))return readNativeAcademyAsset(db,bucket,raw,academy,slot,photoId);
 return readLegacy(db,bucket,raw,'academy-media');
}
export async function uploadAcademyAsset(db,bucket,s,request){
 if(!bucket)bad('MEDIA_STORAGE_UNAVAILABLE',503);
 const type=request.headers.get('content-type')??'';if(!type.startsWith('multipart/form-data;'))bad('FORM_REQUIRED',415);
 const body=await boundedBytes(request,MAX+16384);let form;try{form=await new Response(body,{headers:{'content-type':type}}).formData()}catch{bad('INVALID_FORM')}
 const academy=form.get('academyId'),slot=form.get('slot'),id=form.get('requestId'),file=form.get('file'),caption=String(form.get('caption')??'').trim();
 if(!uuid(academy)||!uuid(id)||!['cover','logo','photo'].includes(slot)||!file||typeof file.arrayBuffer!=='function'||file.size<=0||file.size>MAX||caption.length>200)bad('INVALID_MEDIA');
 await requireAcademyPermission(db,s,academy,'owner');const a=await db.prepare('SELECT cover_url,logo_url FROM academies WHERE id=?').bind(academy).first();if(!a)bad('NOT_FOUND',404);
 const bytes=new Uint8Array(await file.arrayBuffer()),contentType=mime(bytes);if(!contentType)bad('IMAGE_REQUIRED',415);
 const digest=await sha256(bytes),objectKey=key(academy,slot,id,digest),raw=assetReference(academy,slot,id);
 const prior=await db.prepare('SELECT academy_id,slot,sha256,caption FROM playza_native_academy_media WHERE id=?').bind(id).first();
 if(prior){if(prior.academy_id===academy&&prior.slot===slot&&prior.sha256===digest&&prior.caption===caption)return {id,url:privateAcademyAsset(academy,slot,slot==='photo'?id:null),replayed:true};bad('REQUEST_ID_REUSED',409)}
 await bucket.put(objectKey,bytes,{httpMetadata:{contentType,cacheControl:'private, no-store'},customMetadata:{academyId:academy,slot,sha256:digest}});
 const now=new Date().toISOString(),steps=[academyPermissionGuard(db,s,academy,'owner'),db.prepare('INSERT INTO playza_native_academy_media(id,academy_id,slot,object_key,content_type,byte_length,sha256,caption,uploader_id,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)').bind(id,academy,slot,objectKey,contentType,bytes.length,digest,caption,s.account.id,now)];
 if(slot==='photo')steps.push(db.prepare('INSERT INTO academy_photos(id,academy_id,photo_url,caption,uploaded_by,created_at) VALUES(?,?,?,?,?,?)').bind(id,academy,raw,caption||null,s.account.id,now));
 else{const col=slot+'_url';steps.push(db.prepare('INSERT OR REPLACE INTO playza_runtime_assert(id,ok) VALUES(1,(SELECT count(*) FROM academies WHERE id=? AND '+col+' IS ?))').bind(academy,a[col]),db.prepare('UPDATE academies SET '+col+'=? WHERE id=?').bind(raw,academy));}
 try{await db.batch(steps)}catch{bad('ACADEMY_MEDIA_CONFLICT',409)}
 return {id,url:privateAcademyAsset(academy,slot,slot==='photo'?id:null)};
}
