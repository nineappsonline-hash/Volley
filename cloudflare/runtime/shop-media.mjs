import {ApiError,boundedBytes,sha256,uuid,isPlatformAdmin} from './security.mjs';
const max=8*1024*1024;
export const shopMediaId=raw=>typeof raw==='string'&&/^\/api\/cloudflare\/shop-photo\?id=[a-f0-9-]{36}$/i.test(raw)&&uuid(raw.slice(-36))?raw.slice(-36):null;
function mime(b){
 if(b.length>=3&&b[0]===255&&b[1]===216&&b[2]===255)return ['image/jpeg','jpg'];
 if(b.length>=8&&[137,80,78,71,13,10,26,10].every((x,i)=>b[i]===x))return ['image/png','png'];
 if(b.length>=12&&Buffer.from(b.subarray(0,4)).toString()==='RIFF'&&Buffer.from(b.subarray(8,12)).toString()==='WEBP')return ['image/webp','webp'];
 if(b.length>=16&&Buffer.from(b.subarray(4,8)).toString()==='ftyp'&&['avif','avis'].includes(Buffer.from(b.subarray(8,12)).toString()))return ['image/avif','avif'];
 throw new ApiError(415,'SHOP_IMAGE_TYPE');
}
export async function uploadShopPhoto(db,bucket,session,request){
 if(!isPlatformAdmin(session.account)||!bucket)throw new ApiError(403,'ADMIN_REQUIRED');
 const productId=new URL(request.url).searchParams.get('productId');if(!uuid(productId))throw new ApiError(400,'INVALID_PRODUCT');
 const bytes=await boundedBytes(request,max),[type,ext]=mime(bytes);if(request.headers.get('content-type')!==type)throw new ApiError(415,'SHOP_IMAGE_TYPE');
 const id=crypto.randomUUID(),key='shop-media-native/'+productId+'/'+id+'.'+ext,owner=session.account.id;
 await bucket.put(key,bytes,{httpMetadata:{contentType:type,cacheControl:'private, no-store'},customMetadata:{productId,ownerId:owner}});
 try{await db.batch([db.prepare(`INSERT OR REPLACE INTO playza_runtime_assert(id,ok) VALUES(1,(SELECT count(*) FROM playza_runtime_sessions s JOIN _playza_auth_users u ON u.id=s.user_id WHERE s.user_id=? AND s.token_hash=? AND s.revoked_at IS NULL AND lower(json_extract(u.record_json,'$.email'))=? AND json_extract(u.record_json,'$.email_confirmed_at') IS NOT NULL AND json_extract(u.record_json,'$.deleted_at') IS NULL AND (json_extract(u.record_json,'$.banned_until') IS NULL OR julianday(json_extract(u.record_json,'$.banned_until'))<=julianday('now'))))`).bind(owner,session.hash,session.account.email.toLowerCase()),db.prepare('INSERT INTO playza_native_shop_media(id,product_id,owner_id,object_key,content_type,byte_length,sha256,created_at) VALUES(?,?,?,?,?,?,?,?)').bind(id,productId,owner,key,type,bytes.length,await sha256(bytes),new Date().toISOString())])}catch{await bucket.delete(key).catch(()=>{});throw new ApiError(409,'SHOP_IMAGE_NOT_SAVED')}
 return {url:'/api/cloudflare/shop-photo?id='+id};
}
export async function readNativeShopPhoto(db,bucket,id,admin=false,expectedProduct=null){
 if(!uuid(id)||!bucket)throw new ApiError(404,'NOT_FOUND');
 const row=await db.prepare('SELECT * FROM playza_native_shop_media WHERE id=?').bind(id).first();if(!row||expectedProduct&&row.product_id!==expectedProduct)throw new ApiError(404,'NOT_FOUND');
 if(!admin&&!expectedProduct){const visible=await db.prepare("SELECT 1 ok FROM shop_variants v JOIN shop_products p ON p.id=v.product_id JOIN json_each(CASE WHEN json_valid(v.images) THEN v.images ELSE '[]' END) i WHERE v.product_id=? AND v.active=1 AND p.published=1 AND p.deleted_at IS NULL AND i.value=? LIMIT 1").bind(row.product_id,'/api/cloudflare/shop-photo?id='+id).first();if(!visible)throw new ApiError(404,'NOT_FOUND')}
 const object=await bucket.get(row.object_key);if(!object)throw new ApiError(404,'NOT_FOUND');
 const bytes=await boundedBytes(new Response(object.body),max),[type]=mime(bytes);
 if(type!==row.content_type||bytes.length!==row.byte_length||await sha256(bytes)!==row.sha256)throw new ApiError(404,'NOT_FOUND');
 return new Response(bytes,{headers:{'content-type':type,'cache-control':'private, no-store','x-content-type-options':'nosniff','content-security-policy':"default-src 'none'",'referrer-policy':'no-referrer'}});
}
