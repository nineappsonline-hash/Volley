import {expireShopOrders} from './shop-orders.mjs';
import {trainingCatalog} from './training-catalog.mjs';
import {academyFollowerCount} from './academy-member.mjs';
import {uuid,ApiError} from './security.mjs';
import {presentVenueMedia,presentAcademyMedia,presentAcademyGallery,presentShopVariant} from './public-media.mjs';
const PUBLIC_VENUE="v.approval_status='approved' AND (v.academy_id IS NULL OR EXISTS(SELECT 1 FROM academies a WHERE a.id=v.academy_id AND a.is_public=1))";
const VENUE_FIELDS="v.id,v.name,v.address,v.lat,v.lng,v.capacity,v.sport_id,v.school_name,v.rental_cost,v.rental_hours,v.location_link,v.photos,v.cover_url,v.country,v.governorate,v.area,v.unavailable_slots,v.working_hours,v.blocked_dates,v.court_count,v.court_availability,v.created_at,s.id sport_key,s.name sport_name";
const rows=async(db,sql,...args)=>(await db.prepare(sql).bind(...args).all()).results;
function parse(raw,otherwise=[]){try{return typeof raw==='string'?JSON.parse(raw):raw??otherwise;}catch{return otherwise}}
async function venueShape(db,bucket,row,cache){if(!row)return null;const {sport_key,sport_name,...rest}=row;for(const key of ['photos','unavailable_slots','working_hours','blocked_dates','court_availability'])rest[key]=parse(rest[key]);return {...await presentVenueMedia(rest,db,bucket,cache),sport:sport_key?{id:sport_key,name:sport_name}:null}}
function reviewSummary(reviews){return {avg:reviews.length?reviews.reduce((sum,r)=>sum+Number(r.rating),0)/reviews.length:0,count:reviews.length}}
async function programs(db,academyId=null){
 const data=await rows(db,`SELECT p.id,p.academy_id,p.name,p.venue_id,p.gender,p.min_age,p.max_age,s.name sport,a.name academy_name,a.slug academy_slug,v.name venue_name,v.address venue_address,v.governorate venue_governorate,v.area venue_area FROM academy_training_programs p JOIN academies a ON a.id=p.academy_id JOIN sports s ON s.id=p.sport_id JOIN venues v ON v.id=p.venue_id WHERE p.active=1 AND a.is_public=1 AND ${PUBLIC_VENUE} AND (? IS NULL OR a.id=?) ORDER BY p.name,p.id LIMIT 500`,academyId,academyId);
 return data;
}
export async function publicDetails(db,bucket,input){
 if(input.view==='route-exists'){
  if(input.kind==='court'&&uuid(input.id))return {exists:!!await db.prepare(`SELECT 1 ok FROM venues v WHERE v.id=? AND ${PUBLIC_VENUE}`).bind(input.id).first()};
  if(input.kind==='academy'&&typeof input.slug==='string'&&input.slug.length<=200)return {exists:!!await db.prepare('SELECT 1 ok FROM academies WHERE slug=? AND is_public=1').bind(input.slug).first()};
  return {exists:false};
 }
 if(input.view==='sitemap-academies'||input.view==='sitemap-venues'){
  const after=typeof input.after==='string'?input.after:'';
  if(after&&!uuid(after))throw new ApiError(400,'INVALID_CURSOR');
  const active="('volleyball','beach volleyball','basketball','padel','tennis')";
  const sql=input.view==='sitemap-academies'
   ? `SELECT a.id,a.slug FROM academies a WHERE a.is_public=1 AND length(trim(a.slug))>0 AND EXISTS(SELECT 1 FROM sports s WHERE s.academy_id=a.id AND lower(trim(s.name)) IN ${active}) AND a.id>? ORDER BY a.id LIMIT 1000`
   : `SELECT v.id FROM venues v JOIN sports s ON s.id=v.sport_id WHERE ${PUBLIC_VENUE} AND lower(trim(s.name)) IN ${active} AND v.id>? ORDER BY v.id LIMIT 1000`;
  return {rows:await rows(db,sql,after)};
 }
 if(input.view==='training-catalog')return trainingCatalog(db,input);
 if(input.view==='academy-followers')return academyFollowerCount(db,input.id);
 const cache=new Map(),today=new Date().toISOString().slice(0,10);
 if(input.view==='venue'){
  if(!uuid(input.id))return null;
  const venue=await venueShape(db,bucket,await db.prepare(`SELECT ${VENUE_FIELDS} FROM venues v LEFT JOIN sports s ON s.id=v.sport_id WHERE ${PUBLIC_VENUE} AND v.id=?`).bind(input.id).first(),cache);
  if(!venue)return null;
  const [games,reviews]=await Promise.all([
   rows(db,"SELECT id,title,game_date,start_time,duration_hours,court_number FROM friendly_games WHERE playground_id=? AND is_public=1 AND creation_payment_approved=1 AND status NOT IN ('cancelled','completed') AND game_date>=? ORDER BY game_date,start_time,id LIMIT 50",input.id,today),
   rows(db,"SELECT r.id,r.rating,r.comment,r.created_at,p.name member_name FROM playground_ratings r LEFT JOIN profiles p ON p.id=r.member_id WHERE r.venue_id=? ORDER BY r.created_at DESC,r.id LIMIT 50",input.id)]);
  return {venue,games:games.map(g=>({...g,invite_code:null})),rating:reviewSummary(reviews),reviews};
 }
 if(input.view==='courts'){
  const data=await rows(db,`SELECT ${VENUE_FIELDS} FROM venues v JOIN sports s ON s.id=v.sport_id WHERE ${PUBLIC_VENUE} AND v.country IN ('Egypt','مصر') AND lower(s.name) IN ('volleyball','beach volleyball','basketball','padel','tennis') AND (? IS NULL OR lower(s.name)=lower(?)) ORDER BY v.name,v.id LIMIT 500`,input.sport??null,input.sport??null);
  return Promise.all(data.map(r=>venueShape(db,bucket,r,cache)));
 }
 if(input.view==='academy-index'||input.view==='cairo-academies'){
  const sql=input.view==='academy-index'?"SELECT name,slug,area,governorate,description FROM academies WHERE is_public=1 AND length(trim(slug))>0 ORDER BY name,id LIMIT 200":"SELECT a.name,a.slug,a.area,a.governorate,a.description FROM academies a WHERE a.is_public=1 AND length(trim(a.slug))>0 AND a.governorate IN ('Cairo','القاهرة') AND EXISTS(SELECT 1 FROM sports s WHERE s.academy_id=a.id AND lower(s.name)=lower(?)) ORDER BY a.name,a.id LIMIT 12";
  return input.view==='academy-index'?rows(db,sql):rows(db,sql,input.sport??'');
 }
 if(input.view==='academy'){
  if(typeof input.slug!=='string'||input.slug.length>180)return null;
  const row=await db.prepare("SELECT id,name,slug,description,country,governorate,area,lat,lng,cover_url,logo_url,is_public FROM academies WHERE slug=? AND is_public=1").bind(input.slug).first();
  if(!row)return null;
  const [academy,sports,sessions,reviews,photos]=await Promise.all([
   presentAcademyMedia(row,db,bucket,cache),
   rows(db,"SELECT id,name FROM sports WHERE academy_id=? ORDER BY name",row.id),
   rows(db,"SELECT date,time,location FROM training_sessions WHERE academy_id=? AND status='scheduled' AND date>=? ORDER BY date,time LIMIT 6",row.id,today),
   rows(db,"SELECT r.id,r.rating,r.comment,r.created_at,p.name member_name FROM academy_ratings r LEFT JOIN profiles p ON p.id=r.member_id WHERE r.academy_id=? ORDER BY r.created_at DESC,r.id LIMIT 20",row.id),
   rows(db,"SELECT id,photo_url,caption FROM academy_photos WHERE academy_id=? ORDER BY created_at,id LIMIT 100",row.id)]);
  return {academy,sports,sessions,ratings:reviews.map(({member_name,...r})=>({...r,member:{name:member_name}})),photos:(await Promise.all(photos.map(p=>presentAcademyGallery(p,db,bucket,cache)))).filter(p=>p.photo_url)};
 }
 if(input.view==='teams'){
  const [teams,programRows]=await Promise.all([rows(db,`SELECT t.id,t.name,t.gender,t.min_age,t.max_age,t.skill_level,s.id sport_id,s.name sport_name,a.id academy_id,a.name academy_name,a.slug,a.logo_url,a.country,a.governorate,a.area,v.id venue_id,v.name venue_name,v.address venue_address,v.country venue_country,v.governorate venue_governorate,v.area venue_area,v.location_link FROM teams t JOIN academies a ON a.id=t.academy_id JOIN sports s ON s.id=t.sport_id LEFT JOIN venues v ON v.id=t.venue_id AND ${PUBLIC_VENUE} WHERE a.is_public=1 AND length(trim(a.slug))>0 ORDER BY t.name,t.id LIMIT 500`),programs(db)]);
  const result=await Promise.all(teams.map(async t=>({id:t.id,name:t.name,gender:t.gender,min_age:t.min_age,max_age:t.max_age,skill_level:t.skill_level,sport:{id:t.sport_id,name:t.sport_name},academy:await presentAcademyMedia({id:t.academy_id,name:t.academy_name,slug:t.slug,logo_url:t.logo_url,country:t.country,governorate:t.governorate,area:t.area},db,bucket,cache),venue:t.venue_id?{id:t.venue_id,name:t.venue_name,address:t.venue_address,country:t.venue_country,governorate:t.venue_governorate,area:t.venue_area,location_link:t.location_link}:null})));
  return [...result,...programRows.map(p=>({id:'program-'+p.id,name:p.name,gender:p.gender==='male'?'boys':p.gender==='female'?'girls':'mixed',min_age:p.min_age,max_age:p.max_age,skill_level:null,sport:{id:'',name:p.sport},academy:{id:p.academy_id,name:p.academy_name,slug:p.academy_slug,logo_url:null,country:null,governorate:p.venue_governorate,area:p.venue_area},venue:{id:p.venue_id,name:p.venue_name,address:p.venue_address,country:null,governorate:p.venue_governorate,area:p.venue_area,location_link:null}}))];
 }
 throw new ApiError(404,'NOT_FOUND');
}
export async function shopCatalog(db,bucket){
 await expireShopOrders(db);
 const products=await rows(db,"SELECT id,name,name_ar,description,description_ar,price,size_chart,published,gender FROM shop_products WHERE published=1 AND deleted_at IS NULL ORDER BY created_at DESC,id LIMIT 500");
 const variants=await rows(db,"SELECT v.id,v.product_id,v.color,v.color_ar,v.color_hex,v.size,v.images,v.stock,v.active FROM shop_variants v JOIN shop_products p ON p.id=v.product_id WHERE p.published=1 AND p.deleted_at IS NULL AND v.active=1 ORDER BY v.id LIMIT 5000");
 const cache=new Map(),groups=new Map();
 for(const v of await Promise.all(variants.map(v=>presentShopVariant(v,db,bucket,cache)))){const group=groups.get(v.product_id)??[];group.push({...v,active:Boolean(v.active)});groups.set(v.product_id,group)}
 return {rows:products.map(p=>({...p,published:Boolean(p.published),size_chart:parse(p.size_chart),variants:groups.get(p.id)??[]}))};
}
