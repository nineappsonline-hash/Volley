import {privateVenue} from './venue-manager.mjs';
import {presentVenueMedia} from './public-media.mjs';
import { accountRole } from './account.mjs';

// Verify session *before* calling. Public venue rows are explicitly projected,
// while owners, active academy managers and platform admins can inspect their
// own pending venues. No public owner email/telephone or review note is exposed.
const PUBLIC='id,academy_id,name,address,capacity,sport_id,school_name,rental_cost,rental_hours,lat,lng,country,governorate,area,unavailable_slots,court_count,location_link,working_hours,photos,cover_url,approval_status,blocked_dates,court_availability';
const PRIVATE='id,academy_id,name,address,capacity,sport_id,school_name,rental_cost,rental_hours,lat,lng,country,governorate,area,contact_person,contact_phone,unavailable_slots,court_count,location_link,working_hours,photos,cover_url,approval_status,owner_profile_id,blocked_dates,court_availability,review_missing_fields,review_note';
const projection=(fields)=>fields.split(',').map(f=>'v.'+f).join(',')+',s.id sport_key,s.name sport_name';
const withSport=({sport_key,sport_name,...venue})=>({...venue,sport:sport_key&&sport_name?{id:sport_key,name:sport_name}:null});
const arrayFields=['photos','working_hours','blocked_dates','court_availability','unavailable_slots','review_missing_fields'];
export async function accountVenues(db,session,bucket){
 const uid=session.account.id,role=accountRole(session.account);
 const [publicResult,profile]=await Promise.all([
  db.prepare(`SELECT ${projection(PUBLIC)} FROM venues v LEFT JOIN sports s ON s.id=v.sport_id WHERE v.approval_status='approved' AND
    (v.academy_id IS NULL OR EXISTS(SELECT 1 FROM academies a WHERE a.id=v.academy_id AND a.is_public=1))
    ORDER BY v.name,v.id LIMIT 500`).all(),
  db.prepare('SELECT academy_id,is_active FROM profiles WHERE id=?').bind(uid).first()
 ]);
 let managed=[];
 if(role==='super_admin'){
  managed=(await db.prepare(`SELECT ${projection(PRIVATE)} FROM venues v LEFT JOIN sports s ON s.id=v.sport_id ORDER BY v.name,v.id LIMIT 1000`).all()).results;
 }else if(role==='playground_owner'||role==='admin'){
  const isManager=role==='admin'&&!!profile?.is_active&&!!profile.academy_id;
  managed=(await db.prepare(`SELECT ${projection(PRIVATE)} FROM venues v LEFT JOIN sports s ON s.id=v.sport_id WHERE v.owner_profile_id=? ${isManager?'OR v.academy_id=?':''} ORDER BY v.name,v.id LIMIT 500`)
   .bind(...(isManager?[uid,profile.academy_id]:[uid])).all()).results;
 }else{
  // Owner claims are not inferred from a user-editable profile property.
  managed=(await db.prepare(`SELECT ${projection(PRIVATE)} FROM venues v LEFT JOIN sports s ON s.id=v.sport_id WHERE v.owner_profile_id=? ORDER BY v.name,v.id LIMIT 500`).bind(uid).all()).results;
 }
 const cache=new Map(),merged=new Map();
 for(const row of publicResult.results){for(const field of arrayFields)if(typeof row[field]==='string')try{row[field]=JSON.parse(row[field]);}catch{row[field]=[];}merged.set(row.id,await presentVenueMedia(withSport(row),db,bucket,cache));}
 for(const row of managed){const {sport_key,...privateRow}=row;const venue=privateVenue(privateRow);delete venue.sport_name;merged.set(row.id,venue);}
 return {venues:[...merged.values()]};
}
