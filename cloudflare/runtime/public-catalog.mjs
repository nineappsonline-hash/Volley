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
  venues:"SELECT v.id,v.academy_id,v.name,v.address,v.capacity,v.sport_id,v.school_name,v.rental_cost,v.rental_hours,v.lat,v.lng,v.country,v.governorate,v.area,v.unavailable_slots,v.court_count,v.location_link,v.working_hours,v.photos,v.cover_url,v.approval_status,v.blocked_dates,v.court_availability,s.id sport_key,s.name sport_name FROM venues v LEFT JOIN sports s ON s.id=v.sport_id WHERE v.approval_status='approved' AND (v.academy_id IS NULL OR v.academy_id IN (SELECT id FROM academies WHERE is_public=1)) ORDER BY v.name,v.id LIMIT 500"
 }[view];
 if(!sql)return null;
 const result=await db.prepare(sql).all();
 return {rows:await Promise.all(result.results.map(async row=> {
  if(view==='academies')return presentAcademyMedia(row,db,bucket,mediaCache);
  if(view!=='venues')return row;
  for(const key of ['photos','working_hours','unavailable_slots','blocked_dates','court_availability']){
   if(typeof row[key]==='string'){try{row[key]=JSON.parse(row[key]);}catch{row[key]=[];}}
  }
  const {sport_key,sport_name,...venue}=row;
  return presentVenueMedia({...venue,sport:sport_key&&sport_name?{id:sport_key,name:sport_name}:null},db,bucket,mediaCache);
 }))};
}
