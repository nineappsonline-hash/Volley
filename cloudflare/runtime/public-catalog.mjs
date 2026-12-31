import {presentVenueMedia,presentAcademyMedia} from './public-media.mjs';
// Read-only public catalog. Never return owner contact details, private tokens,
// pending venues or unpublished academies in a browser-facing response.
export async function publicCatalog(db,view,bucket) {
 const mediaCache=new Map();
 const sql={
  academies:"SELECT id,name,description,country,governorate,area,lat,lng,cover_url,logo_url,slug FROM academies WHERE is_public=1 ORDER BY name,id LIMIT 500",
  'court-sports':"SELECT min(id) id,name FROM sports WHERE lower(name) IN ('volleyball','beach volleyball','basketball','padel','tennis') GROUP BY name ORDER BY name LIMIT 50",
  sports:"SELECT id,academy_id,name,created_at FROM sports WHERE academy_id IN (SELECT id FROM academies WHERE is_public=1) ORDER BY name,id LIMIT 1000",
  'public-sports':"SELECT academy_id,name FROM sports WHERE academy_id IN (SELECT id FROM academies WHERE is_public=1) AND lower(name) IN ('volleyball','beach volleyball','basketball','padel','tennis') ORDER BY academy_id,name LIMIT 1000",
  'sport-settings':"SELECT sport,min_players FROM sport_settings ORDER BY sport LIMIT 50",
  venues:"SELECT id,academy_id,name,address,capacity,sport_id,school_name,rental_cost,rental_hours,lat,lng,country,governorate,area,unavailable_slots,court_count,location_link,working_hours,photos,cover_url,approval_status,blocked_dates,court_availability FROM venues WHERE approval_status='approved' AND (academy_id IS NULL OR academy_id IN (SELECT id FROM academies WHERE is_public=1)) ORDER BY name,id LIMIT 500"
 }[view];
 if(!sql)return null;
 const result=await db.prepare(sql).all();
 return {rows:await Promise.all(result.results.map(async row=> {
  if(view==='academies')return presentAcademyMedia(row,db,bucket,mediaCache);
  if(view!=='venues')return row;
  for(const key of ['photos','working_hours','unavailable_slots','blocked_dates','court_availability']){
   if(typeof row[key]==='string'){try{row[key]=JSON.parse(row[key]);}catch{row[key]=[];}}
  }
  return presentVenueMedia(row,db,bucket,mediaCache);
 }))};
}
