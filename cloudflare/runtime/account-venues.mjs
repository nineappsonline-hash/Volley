import { accountRole } from './account.mjs';

// Verify session *before* calling. Public venue rows are explicitly projected,
// while owners, active academy managers and platform admins can inspect their
// own pending venues. No public owner email/telephone or review note is exposed.
const PUBLIC='id,academy_id,name,address,capacity,sport_id,school_name,rental_cost,rental_hours,lat,lng,country,governorate,area,unavailable_slots,court_count,location_link,working_hours,photos,cover_url,approval_status,blocked_dates,court_availability';
const PRIVATE='id,academy_id,name,address,capacity,sport_id,school_name,rental_cost,rental_hours,lat,lng,country,governorate,area,contact_person,contact_phone,unavailable_slots,court_count,location_link,working_hours,photos,cover_url,approval_status,owner_profile_id,blocked_dates,court_availability,review_missing_fields,review_note';
const arrayFields=['photos','working_hours','blocked_dates','court_availability','unavailable_slots','review_missing_fields'];
export async function accountVenues(db,session){
 const uid=session.account.id,role=accountRole(session.account);
 const [publicResult,profile]=await Promise.all([
  db.prepare(`SELECT ${PUBLIC} FROM venues WHERE approval_status='approved' AND
    (academy_id IS NULL OR EXISTS(SELECT 1 FROM academies a WHERE a.id=venues.academy_id AND a.is_public=1))
    ORDER BY name,id LIMIT 500`).all(),
  db.prepare('SELECT academy_id,is_active FROM profiles WHERE id=?').bind(uid).first()
 ]);
 let managed=[];
 if(role==='super_admin'){
  managed=(await db.prepare(`SELECT ${PRIVATE} FROM venues ORDER BY name,id LIMIT 1000`).all()).results;
 }else if(role==='playground_owner'||role==='admin'){
  const isManager=role==='admin'&&!!profile?.is_active&&!!profile.academy_id;
  managed=(await db.prepare(`SELECT ${PRIVATE} FROM venues WHERE owner_profile_id=? ${isManager?'OR academy_id=?':''} ORDER BY name,id LIMIT 500`)
   .bind(...(isManager?[uid,profile.academy_id]:[uid])).all()).results;
 }else{
  // Owner claims are not inferred from a user-editable profile property.
  managed=(await db.prepare(`SELECT ${PRIVATE} FROM venues WHERE owner_profile_id=? ORDER BY name,id LIMIT 500`).bind(uid).all()).results;
 }
 const merged=new Map(publicResult.results.map(v=>[v.id,v]));
 for(const venue of managed)merged.set(venue.id,venue);
 return {venues:[...merged.values()].map(row=>{for(const field of arrayFields)if(typeof row[field]==='string'){
   try{row[field]=JSON.parse(row[field]);}catch{row[field]=[];}
  }return row;})};
}
