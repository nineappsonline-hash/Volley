import {ApiError,uuid,sha256,publicUser} from './security.mjs';
import {profileJson} from './account.mjs';
import {normalizedVenue} from './venue-manager.mjs';
import {venuePhotoClaimSteps} from './venue-media.mjs';
const fail=(code,status=400)=>{throw new ApiError(status,code)};
const text=(v,n,required=false)=>{if(v===null||v===undefined||v===''){if(required)fail('INVALID_SIGNUP');return null}if(typeof v!=='string'||v.trim().length>n||required&&!v.trim())fail('INVALID_SIGNUP');return v.trim()||null};
const check=(db,sql,...args)=>db.prepare('INSERT OR REPLACE INTO playza_runtime_assert(id,ok) VALUES(1,('+sql+'))').bind(...args);
export async function registerOwner(db,bucket,input){
 const email=text(input.email,254,true).toLowerCase(),name=text(input.name,100,true),username=input.username,phone=text(input.phone,40,true),business=text(input.businessName,120,true),country=text(input.country,100,true),governorate=text(input.governorate,100),area=text(input.area,100),venues=input.ownerVenues??[];
 if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||typeof username!=='string'||!/^\w{3,20}$/.test(username)||username!==username.toLowerCase()||!/^[+()0-9 .-]+$/.test(phone)||phone.replace(/\D/g,'').length<7||phone.replace(/\D/g,'').length>15||!Array.isArray(venues)||venues.length>10||!/^\$2[aby]\$1[012]\$[./A-Za-z0-9]{53}$/.test(input.passwordHash??'')||!/^[0-9a-f]{64}$/.test(input.ipHash??''))fail('INVALID_SIGNUP');
 const window=Math.floor(Date.now()/900000),emailHash=await sha256(email),limits=await db.batch([
  db.prepare('DELETE FROM playza_runtime_login_limits WHERE bucket_start<?').bind(window-2),
  db.prepare("INSERT INTO playza_runtime_login_limits(bucket_key,bucket_start,attempts) VALUES(?,?,1) ON CONFLICT(bucket_key,bucket_start) DO UPDATE SET attempts=attempts+1 RETURNING attempts").bind('register-ip:'+input.ipHash,window),
  db.prepare("INSERT INTO playza_runtime_login_limits(bucket_key,bucket_start,attempts) VALUES(?,?,1) ON CONFLICT(bucket_key,bucket_start) DO UPDATE SET attempts=attempts+1 RETURNING attempts").bind('register-email:'+emailHash,window)]);
 if(limits[1].results[0].attempts>5||limits[2].results[0].attempts>3)fail('TOO_MANY_ATTEMPTS',429);
 const id=crypto.randomUUID(),owner=crypto.randomUUID(),now=new Date().toISOString(),token=Buffer.from(crypto.getRandomValues(new Uint8Array(48))).toString('hex'),tokenHash=await sha256(token);
 const account={id,email,encrypted_password:input.passwordHash,email_confirmed_at:null,confirmed_at:null,banned_until:null,deleted_at:null,is_anonymous:false,raw_app_meta_data:{provider:'email',providers:['email'],role:'playground_owner'},raw_user_meta_data:{name,username}};
 const steps=[
  db.prepare('INSERT INTO _playza_auth_users(id,record_json) VALUES(?,?)').bind(id,JSON.stringify(account)),
  db.prepare("INSERT INTO profiles(id,email,name,username,phone,country,role,is_active,member_plan,community_visible,availability_days,interested_sports,join_date,created_at) VALUES(?,?,?,?,?,?,'playground_owner',1,'free',0,'[]','[]',?,?)").bind(id,email,business,username,phone,country,now.slice(0,10),now),
  db.prepare("INSERT INTO playground_owners(id,profile_id,business_name,phone,country,governorate,area,status,created_at) VALUES(?,?,?,?,?,?,?,'pending',?)").bind(owner,id,business,phone,country,governorate,area,now),
  db.prepare("INSERT INTO playza_runtime_sessions(token_hash,user_id,created_at,last_seen_at,provider) VALUES(?,?,?,?,'email')").bind(tokenHash,id,now,now)
 ];
 const pool=new Set();
 for(const v of venues){
  if(!v||typeof v!=='object'||Array.isArray(v))fail('INVALID_VENUE');
  if(v.id){if(!uuid(v.id)||pool.has(v.id))fail('INVALID_COURT_CLAIM');pool.add(v.id);const exists=await db.prepare("SELECT id FROM venues WHERE id=? AND owner_profile_id IS NULL AND academy_id IS NULL AND approval_status='approved'").bind(v.id).first();if(!exists)fail('COURT_CLAIM_UNAVAILABLE',409);
   steps.push(check(db,"SELECT count(*) FROM venues WHERE id=? AND owner_profile_id IS NULL AND academy_id IS NULL AND approval_status='approved'",v.id),db.prepare("INSERT INTO playza_native_owner_claims(id,owner_id,venue_id,status,created_at) VALUES(?,?,?,'pending',?)").bind(crypto.randomUUID(),owner,v.id,now));continue;
  }
  const venue=crypto.randomUUID(),sport=text(v.sport,80,true);if(!['volleyball','beach volleyball','basketball','padel','tennis'].includes(sport.toLowerCase()))fail('INVALID_SPORT');
  const sportRow=await db.prepare('SELECT id FROM sports WHERE lower(name)=lower(?) ORDER BY id LIMIT 1').bind(sport).first();if(!sportRow)fail('SPORT_UNAVAILABLE');
  const patch={name:v.name,address:v.address,contact_phone:v.contact_phone??phone,country:v.country??country,governorate:v.governorate??governorate,area:v.area??area,sport_id:sportRow.id,location_link:v.location_link,rental_cost:v.rental_cost,rental_hours:v.rental_hours??1,court_count:v.court_count??1,photos:v.photos??[],cover_url:v.cover_url??null,court_availability:v.court_availability??[]};
  const n=await normalizedVenue(db,bucket,null,patch,venue,input.draftHash,true),data={...n.out,owner_profile_id:id,academy_id:null,approval_status:'pending',review_missing_fields:'[]',blocked_dates:'[]',unavailable_slots:'[]',created_at:now,id:venue};
  const keys=Object.keys(data);steps.push(...venuePhotoClaimSteps(db,n.claims,input.draftHash,venue),db.prepare('INSERT INTO venues('+keys.join(',')+') VALUES('+keys.map(()=>'?').join(',')+')').bind(...keys.map(k=>data[k])));
 }
 try{await db.batch(steps)}catch(e){if(/UNIQUE constraint failed|constraint failed/i.test(String(e)))fail('ACCOUNT_OR_COURT_ALREADY_EXISTS',409);fail('OWNER_SIGNUP_CONFLICT',409)}
 const profile=await db.prepare('SELECT * FROM profiles WHERE id=?').bind(id).first();return {token,user:publicUser(account),profile:profileJson(profile,account)};
}
