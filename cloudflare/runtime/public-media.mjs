import {venueRefId,venuePhotoAvailable,publicVenueAsset} from './venue-media.mjs';
import {assetRef,nativeAcademyAssetExists,readNativeAcademyAsset} from './academy-media.mjs';
import {shopMediaId,readNativeShopPhoto} from './shop-media.mjs';
import {ApiError,boundedBytes,uuid,sha256} from './security.mjs';

const PROJECTS=new Set(['hunnsvaodzptrvvdnrva','uhmcrsplprswkfbguguz','jqysnlkykznwdonicwsm']);
const IMAGE_BUCKETS=new Set(['venue-photos','academy-media','shop-images']);
const MAX_BYTES=15*1024*1024;
const SAFE_TYPES=new Set(['image/jpeg','image/jpg','image/png','image/webp','image/gif']);
const PREFIX='/storage/v1/object/public/';
const routeBase='/api/cloudflare/public-media?';
const allowedSegment=segment=>segment.length>0&&segment.length<=255&&segment!=='.'&&segment!=='..'&&!/[\\/\u0000-\u001f\u007f]/.test(segment);

export function mediaReference(value,expectedBucket){
 if(typeof value!=='string'||!IMAGE_BUCKETS.has(expectedBucket))return null;
 let parsed;try{parsed=new URL(value);}catch{return null;}
 if(parsed.protocol!=='https:'||parsed.username||parsed.password||parsed.port||parsed.search||parsed.hash||!parsed.pathname.startsWith(PREFIX))return null;
 const project=parsed.hostname.endsWith('.supabase.co')?parsed.hostname.slice(0,-'.supabase.co'.length):'';
 if(!PROJECTS.has(project))return null;
 let parts;try{parts=parsed.pathname.slice(PREFIX.length).split('/').map(decodeURIComponent);}catch{return null;}
 if(parts.length<2||parts[0]!==expectedBucket||!parts.every(allowedSegment))return null;
 // Reject any attempted traversal encoded before URL normalization by requiring
 // raw path to have no dot-segment or encoded slash/backslash.
 if(/(?:^|\/)(?:\.{1,2}|%2e(?:%2e)?)(?:\/|$)|%2f|%5c/i.test(value.slice(value.indexOf(PREFIX))))return null;
 const objectKey=parts.join('/');
 return {project,bucket:expectedBucket,objectKey,objectName:parts.slice(1).join('/'),sourceUrl:value};
}
export async function verifiedMediaRecord(db,ref){
 if(!db)return null;
 try{
  const row=await db.prepare(`SELECT source_url,source_project,bucket_id,object_name,r2_key,sha256,bytes,content_type,verified_at
   FROM _playza_migration_public_media WHERE source_project=? AND bucket_id=? AND object_name=? AND verified_at IS NOT NULL
   ORDER BY CASE WHEN source_url=? THEN 0 ELSE 1 END,verified_at DESC LIMIT 1`)
   .bind(ref.project,ref.bucket,ref.objectName,ref.sourceUrl).first();
  if(!row||row.r2_key!=='public-media/'+ref.project+'/'+ref.objectKey||! /^[0-9a-f]{64}$/i.test(row.sha256??'')||
    !Number.isSafeInteger(Number(row.bytes))||Number(row.bytes)<=0||Number(row.bytes)>MAX_BYTES||!SAFE_TYPES.has(String(row.content_type).toLowerCase()))return null;
  return {...row,bytes:Number(row.bytes),sha256:row.sha256.toLowerCase(),content_type:row.content_type.toLowerCase()==='image/jpg'?'image/jpeg':row.content_type.toLowerCase()};
 }catch{return null;}
}
function provenanceMatches(object,record,ref){
 const metadata=object?.customMetadata??object?.metadata?.customMetadata??{};
 const sourceProject=metadata['source-project']??metadata.sourceProject??metadata.source_project;
 return !!object&&(!sourceProject||sourceProject===ref.project)&&!(typeof object.size==='number'&&object.size!==record.bytes);
}
function photoArray(raw){
 try{const items=typeof raw==='string'?JSON.parse(raw):raw;return Array.isArray(items)?items:[];}catch{return [];}
}
function localUrl(entity,id,slot,index){
 const params=new URLSearchParams({entity,id,slot,...(index===undefined?{}:{index:String(index)})});
 return routeBase+params.toString();
}
async function availableUrl(db,bucket,entity,id,slot,index,raw,cache){
 if(entity==='venue'&&venueRefId(raw))return await venuePhotoAvailable(db,bucket,id,raw)?localUrl(entity,id,slot,index):null;
 if(assetRef(raw)&&(entity==='academy'||entity==='gallery')){
  const ref=assetRef(raw),academy=entity==='academy'?id:ref[0];
  return await nativeAcademyAssetExists(db,bucket,raw,academy,slot,entity==='gallery'?id:null)?localUrl(entity,id,slot,index):null;
 }
 const expected=entity==='venue'?'venue-photos':entity==='shop'?'shop-images':'academy-media',ref=mediaReference(raw,expected);
 if(!bucket||!uuid(id)||!ref)return null;
 const cacheKey=ref.project+':'+ref.objectKey;
 if(!cache.has(cacheKey)){
  cache.set(cacheKey,(async()=>{try{const record=await verifiedMediaRecord(db,ref);if(!record)return false;const object=typeof bucket.head==='function'?await bucket.head(record.r2_key):await bucket.get(record.r2_key);return provenanceMatches(object,record,ref);}catch{return false;}})());
 }
 return await cache.get(cacheKey)?localUrl(entity,id,slot,index):null;
}
export async function presentVenueMedia(row,db,bucket,cache=new Map()){
 const {_public_media,...venue}=row;
 if(_public_media===0||_public_media===false)return {...venue,photos:[],cover_url:null};
 const photos=photoArray(venue.photos).slice(0,100),urls=await Promise.all(photos.map((ref,i)=>availableUrl(db,bucket,'venue',venue.id,'photo',i,ref,cache)));
 return {...venue,cover_url:await availableUrl(db,bucket,'venue',venue.id,'cover',undefined,venue.cover_url,cache),photos:urls.filter(Boolean)};
}
export async function presentAcademyMedia(row,db,bucket,cache=new Map()){
 return {...row,cover_url:await availableUrl(db,bucket,'academy',row.id,'cover',undefined,row.cover_url,cache),logo_url:await availableUrl(db,bucket,'academy',row.id,'logo',undefined,row.logo_url,cache)};
}
function imageType(bytes){
 if(bytes.length>=3&&bytes[0]===255&&bytes[1]===216&&bytes[2]===255)return 'image/jpeg';
 if(bytes.length>=8&&[137,80,78,71,13,10,26,10].every((n,i)=>bytes[i]===n))return 'image/png';
 if(bytes.length>=12&&Buffer.from(bytes.subarray(0,4)).toString()==='RIFF'&&Buffer.from(bytes.subarray(8,12)).toString()==='WEBP')return 'image/webp';
 if(bytes.length>=6&&['GIF87a','GIF89a'].includes(Buffer.from(bytes.subarray(0,6)).toString()))return 'image/gif';
 return null;
}
export async function readPublicMedia(db,bucket,input){
 if(!bucket||!uuid(input.id)||!['venue','academy','gallery','shop'].includes(input.entity))throw new ApiError(404,'NOT_FOUND');
 let raw,expected,academyId;
 if(input.entity==='venue'){
  if(!['cover','photo'].includes(input.slot))throw new ApiError(404,'NOT_FOUND');
  const venue=await db.prepare(`SELECT v.cover_url,v.photos FROM venues v WHERE v.id=? AND v.approval_status='approved' AND (v.academy_id IS NULL OR EXISTS(SELECT 1 FROM academies a WHERE a.id=v.academy_id AND a.is_public=1)) LIMIT 1`).bind(input.id).first();
  if(!venue)throw new ApiError(404,'NOT_FOUND');
  if(input.slot==='cover')raw=venue.cover_url;
  else{const index=Number(input.index);if(input.index===null||input.index===undefined||!Number.isInteger(index)||index<0||index>=100)throw new ApiError(404,'NOT_FOUND');raw=photoArray(venue.photos)[index];}
  expected='venue-photos';
 }else if(input.entity==='gallery'){
  if(input.slot!=='photo')throw new ApiError(404,'NOT_FOUND');
  const row=await db.prepare("SELECT p.photo_url,p.academy_id FROM academy_photos p JOIN academies a ON a.id=p.academy_id WHERE p.id=? AND a.is_public=1").bind(input.id).first();
  raw=row?.photo_url;academyId=row?.academy_id;expected='academy-media';
 }else if(input.entity==='shop'){
  if(input.slot!=='photo')throw new ApiError(404,'NOT_FOUND');
  const row=await db.prepare("SELECT v.images FROM shop_variants v JOIN shop_products p ON p.id=v.product_id WHERE v.id=? AND v.active=1 AND p.published=1 AND p.deleted_at IS NULL").bind(input.id).first();
  const index=Number(input.index);if(input.index==null||!Number.isInteger(index)||index<0||index>=100)throw new ApiError(404,'NOT_FOUND');
  raw=photoArray(row?.images)[index];expected='shop-images';
 }else{
  if(!['cover','logo'].includes(input.slot))throw new ApiError(404,'NOT_FOUND');
  const academy=await db.prepare('SELECT cover_url,logo_url FROM academies WHERE id=? AND is_public=1 LIMIT 1').bind(input.id).first();
  if(!academy)throw new ApiError(404,'NOT_FOUND');
  raw=input.slot==='cover'?academy.cover_url:academy.logo_url;academyId=input.id;expected='academy-media';
 }
 if(expected==='venue-photos'&&venueRefId(raw))return publicVenueAsset(db,bucket,input.id,raw);
 if(expected==='academy-media'&&assetRef(raw))return readNativeAcademyAsset(db,bucket,raw,academyId,input.slot,input.entity==='gallery'?input.id:null);
 if(expected==='shop-images'&&shopMediaId(raw))return readNativeShopPhoto(db,bucket,shopMediaId(raw));
 return readVerifiedRawMedia(db,bucket,raw,expected);
}
export async function readVerifiedRawMedia(db,bucket,raw,expected){
 const ref=mediaReference(raw,expected);if(!ref)throw new ApiError(404,'NOT_FOUND');
 const record=await verifiedMediaRecord(db,ref);if(!record)throw new ApiError(404,'NOT_FOUND');
 const object=await bucket.get(record.r2_key);if(!provenanceMatches(object,record,ref))throw new ApiError(404,'NOT_FOUND');
 const bytes=await boundedBytes(new Response(object.body),MAX_BYTES),type=imageType(bytes);
 if(!type||type!==record.content_type||bytes.length!==record.bytes||await sha256(bytes)!==record.sha256)throw new ApiError(404,'NOT_FOUND');
 return new Response(bytes,{headers:{'content-type':type,'cache-control':'no-store','x-content-type-options':'nosniff','content-security-policy':"default-src 'none'",'referrer-policy':'no-referrer','content-disposition':'inline'}});
}

export async function presentAcademyGallery(row,db,bucket,cache=new Map()){return {...row,photo_url:await availableUrl(db,bucket,'gallery',row.id,'photo',undefined,row.photo_url,cache)}}
export async function presentShopVariant(row,db,bucket,cache=new Map()){const urls=await Promise.all(photoArray(row.images).slice(0,100).map(async(url,i)=>{if(shopMediaId(url)){try{const m=await db.prepare('SELECT object_key,product_id FROM playza_native_shop_media WHERE id=?').bind(shopMediaId(url)).first();if(m&&m.product_id===row.product_id&&await bucket.head(m.object_key))return url;}catch{}return null;}return availableUrl(db,bucket,'shop',row.id,'photo',i,url,cache);}));return {...row,images:urls.filter(Boolean)}}
