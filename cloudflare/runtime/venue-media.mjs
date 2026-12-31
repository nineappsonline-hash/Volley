// Native court photos: private draft capability, bound atomically to one venue,
// read publicly only through an approved listing's current image slots.
import {ApiError,uuid,sha256,boundedBytes} from './security.mjs';
const MAX=4*1024*1024,hex64=v=>typeof v==='string'&&/^[0-9a-f]{64}$/.test(v);
const fail=(code,status=400)=>{throw new ApiError(status,code)};
export const venueRef=id=>'native-venue/'+id;
export const venueRefId=raw=>typeof raw==='string'&&/^native-venue\/[a-f0-9-]{36}$/i.test(raw)&&uuid(raw.slice(13))?raw.slice(13):null;
const key=(id,digest)=>'venue-media-native/'+id+'/'+digest;
const mime=b=>b.length>=3&&b[0]===255&&b[1]===216&&b[2]===255?'image/jpeg':b.length>=8&&[137,80,78,71,13,10,26,10].every((v,i)=>b[i]===v)?'image/png':b.length>=12&&Buffer.from(b.subarray(0,4)).toString()==='RIFF'&&Buffer.from(b.subarray(8,12)).toString()==='WEBP'?'image/webp':null;
export const managedPhotoPath=(venue,slot,index)=>'/api/cloudflare/venue-manager?'+new URLSearchParams({action:'photo',venueId:venue,slot,...(index===undefined?{}:{index:String(index)})}).toString();
export function draftPhotoId(raw){
 if(typeof raw!=='string')return null;
 try{const url=new URL(raw);if(url.protocol!=='https:'||!['playza.life','www.playza.life','playza-native-qa-web.zaitandfilter.workers.dev'].includes(url.hostname)||url.username||url.password||url.port||url.hash||url.pathname!=='/api/court-signup/photos'||[...url.searchParams.keys()].join(',')!=='id')return null;return uuid(url.searchParams.get('id'))?url.searchParams.get('id'):null}catch{return null}
}
const record=async(db,id)=>uuid(id)?db.prepare('SELECT * FROM playza_native_venue_media WHERE id=?').bind(id).first():null;
const valid=m=>m&&hex64(m.sha256)&&m.object_key===key(m.id,m.sha256)&&Number.isSafeInteger(m.byte_length)&&m.byte_length>0&&m.byte_length<=MAX;
async function bytes(bucket,m){
 if(!bucket||!valid(m))fail('NOT_FOUND',404);const o=await bucket.get(m.object_key);if(!o)fail('NOT_FOUND',404);
 const b=await boundedBytes(new Response(o.body),MAX);if(b.length!==m.byte_length||mime(b)!==m.content_type||await sha256(b)!==m.sha256)fail('NOT_FOUND',404);
 return new Response(b,{headers:{'content-type':m.content_type,'cache-control':'private,no-store','x-content-type-options':'nosniff','content-security-policy':"default-src 'none'",'referrer-policy':'no-referrer'}});
}
export async function publicVenueAsset(db,bucket,venue,raw){
 const id=venueRefId(raw),m=await record(db,id);if(!m||m.venue_id!==venue)fail('NOT_FOUND',404);return bytes(bucket,m);
}
export async function venuePhotoAvailable(db,bucket,venue,raw){
 try{const id=venueRefId(raw),m=await record(db,id);if(!valid(m)||m.venue_id!==venue)return false;const o=typeof bucket.head==='function'?await bucket.head(m.object_key):await bucket.get(m.object_key);return !!o&&!(typeof o.size==='number'&&o.size!==m.byte_length)}catch{return false}
}
export async function draftVenuePhoto(db,bucket,input){
 if(!hex64(input.draftHash)||!uuid(input.id))fail('NOT_FOUND',404);
 const m=await record(db,input.id);if(!m||m.draft_hash!==input.draftHash||m.venue_id!==null||Date.parse(m.expires_at)<=Date.now())fail('NOT_FOUND',404);return bytes(bucket,m);
}
export async function uploadVenuePhoto(db,bucket,request){
 if(!bucket)fail('PHOTO_STORAGE_UNAVAILABLE',503);
 const draft=request.headers.get('x-playza-draft-hash'),ip=request.headers.get('x-playza-upload-ip');if(!hex64(draft)||!hex64(ip))fail('INVALID_DRAFT');
 const b=await boundedBytes(request,MAX),content=mime(b);if(!content)fail('IMAGE_REQUIRED',415);
 const now=new Date(),day=Math.floor(now.getTime()/86400000),hour=Math.floor(now.getTime()/3600000);
 const limits=await db.batch([
  db.prepare('DELETE FROM playza_native_venue_photo_limits WHERE expires_at<?').bind(now.toISOString()),
  db.prepare('INSERT INTO playza_native_venue_photo_limits(key,window,attempts,expires_at) VALUES(?,?,1,?) ON CONFLICT(key,window) DO UPDATE SET attempts=attempts+1 RETURNING attempts').bind('ip:'+ip,day,new Date((day+2)*86400000).toISOString()),
  db.prepare('INSERT INTO playza_native_venue_photo_limits(key,window,attempts,expires_at) VALUES(?,?,1,?) ON CONFLICT(key,window) DO UPDATE SET attempts=attempts+1 RETURNING attempts').bind('draft:'+draft,day,new Date((day+2)*86400000).toISOString()),
  db.prepare('INSERT INTO playza_native_venue_photo_limits(key,window,attempts,expires_at) VALUES(?,?,1,?) ON CONFLICT(key,window) DO UPDATE SET attempts=attempts+1 RETURNING attempts').bind('global',hour,new Date((hour+48)*3600000).toISOString())
 ]);
 if(limits[1].results[0].attempts>20||limits[2].results[0].attempts>20||limits[3].results[0].attempts>200)fail('PHOTO_UPLOAD_LIMIT',429);
 const id=crypto.randomUUID(),digest=await sha256(b),object=key(id,digest);await bucket.put(object,b,{httpMetadata:{contentType:content,cacheControl:'private,no-store'},customMetadata:{sha256:digest}});
 await db.prepare('INSERT INTO playza_native_venue_media(id,draft_hash,object_key,content_type,byte_length,sha256,created_at,expires_at) VALUES(?,?,?,?,?,?,?,?)').bind(id,draft,object,content,b.length,digest,now.toISOString(),new Date(now.getTime()+86400000).toISOString()).run();
 return {id};
}
// Called by venue save or owner registration with the server-derived draft hash.
// Existing raw references may be retained only if they already belong to the
// same venue; a draft image cannot be claimed by two venues.
export async function prepareVenuePhotos(db,bucket,old,patch,venue,draftHash){
 const previous=old?{photos:JSON.parse(old.photos??'[]')??[],cover_url:old.cover_url}: {photos:[],cover_url:null};
 if(!Array.isArray(previous.photos))fail('MEDIA_RECONCILIATION_REQUIRED');
 const claims=new Set();
 async function normalize(value){
  if(typeof value!=='string')fail('INVALID_PHOTO');
  if(previous.photos.includes(value)||previous.cover_url===value)return value;
  // Private presentation URLs are only aliases for slots in the prior row.
  for(let i=0;i<previous.photos.length;i++)if(value===managedPhotoPath(venue,'photo',i))return previous.photos[i];
  if(previous.cover_url&&value===managedPhotoPath(venue,'cover'))return previous.cover_url;
  const id=draftPhotoId(value);if(!id||!hex64(draftHash))fail('PHOTO_UPLOAD_REQUIRED');
  const m=await record(db,id);if(!valid(m)||m.draft_hash!==draftHash||m.venue_id!==null||Date.parse(m.expires_at)<=Date.now())fail('PHOTO_DRAFT_EXPIRED_OR_IN_USE');
  const o=typeof bucket?.head==='function'?await bucket.head(m.object_key):await bucket?.get(m.object_key);
  if(!o||typeof o.size==='number'&&o.size!==m.byte_length)fail('PHOTO_DRAFT_UNAVAILABLE');
  claims.add(id);return venueRef(id);
 }
 const photos=patch.photos===undefined?previous.photos:patch.photos,cover=patch.cover_url===undefined?previous.cover_url:patch.cover_url;
 if(!Array.isArray(photos)||photos.length>Math.max(20,Math.min(100,previous.photos.length)))fail('INVALID_PHOTOS');const normalized=[];
 for(const p of photos)normalized.push(await normalize(p));const distinct=[...new Set(normalized)],normalizedCover=cover===null?null:await normalize(cover);
 return {photos:JSON.stringify(distinct),cover_url:normalizedCover,claims:[...claims]};
}
export function venuePhotoClaimSteps(db,claims,draftHash,venue){
 return claims.flatMap(id=>[db.prepare('INSERT OR REPLACE INTO playza_runtime_assert(id,ok) VALUES(1,(SELECT count(*) FROM playza_native_venue_media WHERE id=? AND draft_hash=? AND venue_id IS NULL AND julianday(expires_at)>julianday(\'now\')))').bind(id,draftHash),db.prepare('UPDATE playza_native_venue_media SET venue_id=? WHERE id=? AND draft_hash=? AND venue_id IS NULL').bind(venue,id,draftHash)]);
}
