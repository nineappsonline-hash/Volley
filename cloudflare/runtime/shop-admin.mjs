import {ApiError,uuid,isPlatformAdmin} from './security.mjs';
import {piastres} from './games.mjs';
import {mediaReference,verifiedMediaRecord,readVerifiedRawMedia} from './public-media.mjs';
import {shopMediaId,readNativeShopPhoto} from './shop-media.mjs';
const fail=(code,status=409)=>{throw new ApiError(status,code)};
const assert=(db,sql,...args)=>db.prepare('INSERT OR REPLACE INTO playza_runtime_assert(id,ok) VALUES(1,('+sql+'))').bind(...args);
const guard=(db,s)=>assert(db,`SELECT count(*) FROM playza_runtime_sessions s JOIN _playza_auth_users u ON u.id=s.user_id WHERE s.user_id=? AND s.token_hash=? AND s.revoked_at IS NULL AND lower(json_extract(u.record_json,'$.email'))=? AND json_extract(u.record_json,'$.email_confirmed_at') IS NOT NULL AND json_extract(u.record_json,'$.deleted_at') IS NULL AND (json_extract(u.record_json,'$.banned_until') IS NULL OR julianday(json_extract(u.record_json,'$.banned_until'))<=julianday('now'))`,s.account.id,s.hash,s.account.email.toLowerCase());
const clean=(x,n)=>typeof x==='string'&&x.trim().length<=n?x.trim():'';
function array(x){try{const a=typeof x==='string'?JSON.parse(x):x??[];return Array.isArray(a)?a:[]}catch{return []}}
const adminMediaUrl=(variant,index)=>'/api/cloudflare/shop-photo?variantId='+variant+'&index='+index;
export async function shopAdmin(db,bucket,s,input){
 if(!s||!isPlatformAdmin(s.account))fail('ADMIN_REQUIRED',403);
 if(input.action==='admin-products'){
  const rows=(await db.prepare('SELECT * FROM shop_products WHERE deleted_at IS NULL ORDER BY created_at DESC,id DESC LIMIT 500').all()).results;
  const variants=(await db.prepare('SELECT v.* FROM shop_variants v JOIN shop_products p ON p.id=v.product_id WHERE p.deleted_at IS NULL ORDER BY v.id LIMIT 10000').all()).results,groups=new Map();
  for(const v of variants){const list=groups.get(v.product_id)??[],images=array(v.images).map((url,i)=>shopMediaId(url)?url:mediaReference(url,'shop-images')?adminMediaUrl(v.id,i):null).filter(Boolean);list.push({...v,active:!!v.active,images});groups.set(v.product_id,list)}
  return {products:rows.map(p=>({...p,published:!!p.published,size_chart:array(p.size_chart),variants:groups.get(p.id)??[]}))};
 }
 if(input.action==='delete-product'){
  if(!uuid(input.productId))fail('INVALID_PRODUCT',400);
  try{await db.batch([guard(db,s),assert(db,'SELECT count(*) FROM shop_products WHERE id=? AND deleted_at IS NULL',input.productId),db.prepare('UPDATE shop_products SET published=0,deleted_at=? WHERE id=?').bind(new Date().toISOString(),input.productId),db.prepare('UPDATE shop_variants SET active=0 WHERE product_id=?').bind(input.productId)])}catch{fail('SHOP_PRODUCT_CONFLICT')}return {ok:true};
 }
 if(input.action!=='save-product')fail('INVALID_ACTION',400);
 const p=input.product,variants=input.variants;
 if(!p||!uuid(p.id)||!Array.isArray(variants)||variants.length>200||typeof p.published!=='boolean'||!['men','women','unisex'].includes(p.gender??'unisex'))fail('INVALID_PRODUCT',400);
 const name=clean(p.name,120),price=piastres(p.price),sizeChart=p.size_chart;
 if(!name||price<=0||price>100000000||!Array.isArray(sizeChart)||sizeChart.length>100)fail('INVALID_PRODUCT',400);
 const sizes=new Set();for(const row of sizeChart){const size=clean(row?.size,30);if(!size||sizes.has(size)||!Number.isFinite(row.chest)||!Number.isFinite(row.length)||row.chest<0||row.length<0||p.published&&(row.chest<=0||row.length<=0))fail('INVALID_SIZE_CHART',400);sizes.add(size)}
 if(p.published&&(!variants.length||!sizeChart.length||!variants.some(v=>v.active)))fail('PRODUCT_NEEDS_VARIANTS');
 const existing=await db.prepare('SELECT * FROM shop_products WHERE id=?').bind(p.id).first();if(existing?.deleted_at)fail('SHOP_PRODUCT_DELETED');
 const seen=new Set(),ids=new Set(),cmd=[guard(db,s)],checked=[];
 // Resolve admin proxy references back to exact verified legacy paths, without
 // leaking source URLs or permitting arbitrary remote URLs.
 for(const v of variants){
  const color=clean(v?.color,100),size=clean(v?.size,30),hex=clean(v?.color_hex,10);
  if(!uuid(v?.id)||v.product_id!==p.id||ids.has(v.id)||!color||!size||!/^#[a-f0-9]{6}$/i.test(hex)||typeof v.active!=='boolean'||!Number.isInteger(v.stock)||v.stock<0||v.stock>1000000||!Array.isArray(v.images)||v.images.length>100)fail('INVALID_VARIANT',400);
  const key=color+'\n'+size;if(seen.has(key))fail('DUPLICATE_VARIANT',400);seen.add(key);ids.add(v.id);
  const old=await db.prepare('SELECT * FROM shop_variants WHERE id=?').bind(v.id).first();
  if(old&&(old.product_id!==p.id||old.stock!==v.original_stock))fail('STOCK_CHANGED');
  if(!old&&v.original_stock!=null)fail('STOCK_CHANGED');
  const images=[];
  for(const raw of [...new Set(v.images)]){
   const nid=shopMediaId(raw);
   if(nid){const m=await db.prepare('SELECT id,object_key,product_id FROM playza_native_shop_media WHERE id=? AND product_id=?').bind(nid,p.id).first();if(!m||!bucket||!await bucket.head(m.object_key))fail('SHOP_IMAGE_NOT_AVAILABLE');images.push(raw);continue}
   let parsed;try{parsed=new URL(raw,'https://playza.invalid')}catch{fail('INVALID_SHOP_IMAGE',400)}
   if(parsed.origin!=='https://playza.invalid'||parsed.pathname!=='/api/cloudflare/shop-photo'||!uuid(parsed.searchParams.get('variantId')))fail('INVALID_SHOP_IMAGE',400);
   const sid=parsed.searchParams.get('variantId'),index=Number(parsed.searchParams.get('index')),source=await db.prepare('SELECT images FROM shop_variants WHERE id=? AND product_id=?').bind(sid,p.id).first();
   const value=Number.isInteger(index)&&index>=0?array(source?.images)[index]:null,ref=mediaReference(value,'shop-images');
   if(!ref||!await verifiedMediaRecord(db,ref))fail('SHOP_IMAGE_NOT_AVAILABLE');images.push(value);
  }
  if(p.published&&v.active&&(!images.length||!sizes.has(size)))fail('PRODUCT_NEEDS_PHOTOS_AND_MEASUREMENTS');
  checked.push({old,id:v.id,color,size,hex,color_ar:clean(v.color_ar,100),stock:v.stock,active:v.active,images:JSON.stringify(images)});
 }
 if(existing)cmd.push(assert(db,'SELECT count(*) FROM shop_products WHERE id=? AND deleted_at IS NULL AND published IS ? AND price IS ?',p.id,existing.published,existing.price),db.prepare('UPDATE shop_products SET name=?,name_ar=?,description=?,description_ar=?,price=?,size_chart=?,gender=?,published=? WHERE id=?').bind(name,clean(p.name_ar,120),clean(p.description,5000),clean(p.description_ar,5000),price/100,JSON.stringify(sizeChart),p.gender??'unisex',Number(p.published),p.id));
 else cmd.push(assert(db,'SELECT CASE WHEN count(*)=0 THEN 1 ELSE 0 END FROM shop_products WHERE id=?',p.id),db.prepare('INSERT INTO shop_products(id,name,name_ar,description,description_ar,price,size_chart,published,created_at,gender) VALUES(?,?,?,?,?,?,?,?,?,?)').bind(p.id,name,clean(p.name_ar,120),clean(p.description,5000),clean(p.description_ar,5000),price/100,JSON.stringify(sizeChart),Number(p.published),new Date().toISOString(),p.gender??'unisex'));
 for(const v of checked){
  if(v.old)cmd.push(assert(db,'SELECT count(*) FROM shop_variants WHERE id=? AND product_id=? AND stock=?',v.id,p.id,v.old.stock),db.prepare('UPDATE shop_variants SET color=?,color_ar=?,color_hex=?,size=?,images=?,stock=?,active=? WHERE id=?').bind(v.color,v.color_ar,v.hex,v.size,v.images,v.stock,Number(v.active),v.id));
  else cmd.push(assert(db,'SELECT CASE WHEN count(*)=0 THEN 1 ELSE 0 END FROM shop_variants WHERE id=?',v.id),db.prepare('INSERT INTO shop_variants(id,product_id,color,color_ar,color_hex,size,images,stock,active) VALUES(?,?,?,?,?,?,?,?,?)').bind(v.id,p.id,v.color,v.color_ar,v.hex,v.size,v.images,v.stock,Number(v.active)));
 }
 // Not-in list encoded as JSON avoids D1's 100-binding parameter limit.
 cmd.push(db.prepare('UPDATE shop_variants SET active=0 WHERE product_id=? AND NOT EXISTS(SELECT 1 FROM json_each(?) WHERE value=shop_variants.id)').bind(p.id,JSON.stringify([...ids])));
 try{await db.batch(cmd)}catch{fail('SHOP_PRODUCT_CONFLICT')}return {id:p.id};
}
export async function adminShopPhoto(db,bucket,s,input){
 if(!s||!isPlatformAdmin(s.account))fail('NOT_FOUND',404);
 if(input.id)return readNativeShopPhoto(db,bucket,input.id,true);
 if(!uuid(input.variantId)||input.index===null||!Number.isInteger(Number(input.index))||Number(input.index)<0||Number(input.index)>99)fail('NOT_FOUND',404);
 const v=await db.prepare('SELECT images,product_id FROM shop_variants WHERE id=?').bind(input.variantId).first();if(!v)fail('NOT_FOUND',404);
 const raw=array(v.images)[Number(input.index)],nid=shopMediaId(raw);
 return nid?readNativeShopPhoto(db,bucket,nid,true,v.product_id):readVerifiedRawMedia(db,bucket,raw,'shop-images');
}
