import {ApiError, uuid, sha256, publicUser, isPlatformAdmin} from './security.mjs';
import {profileJson} from './account.mjs';
import {normalizedVenue} from './venue-manager.mjs';
import {venuePhotoClaimSteps} from './venue-media.mjs';
import {academyPermissionGuard,requireAcademyPermission} from './academy-permissions.mjs';
import {piastres} from './games.mjs';

const fail=(code,status=400)=>{throw new ApiError(status,code)};
const check=(db,sql,...args)=>db.prepare('INSERT OR REPLACE INTO playza_runtime_assert(id,ok) VALUES(1,('+sql+'))').bind(...args);
const rows=async(db,sql,...args)=>(await db.prepare(sql).bind(...args).all()).results;
const str=(v,max,required=false)=>{if(v==null||v===''){if(required)fail('INVALID_ACADEMY_FIELDS');return null}if(typeof v!=='string'||v.trim().length>max||required&&!v.trim())fail('INVALID_ACADEMY_FIELDS');return v.trim()||null};
const phone=v=>{const p=str(v,40,true);if(!/^[+()0-9 .-]+$/.test(p)||p.replace(/\D/g,'').length<7||p.replace(/\D/g,'').length>15)fail('INVALID_PHONE');return p};
const date=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v+'T00:00:00Z'))&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v;
const SPORTS=['Football','Basketball','Handball','Volleyball','Beach Volleyball','Tennis','Swimming','Padel','Squash','Table Tennis','Badminton','Gymnastics','Karate','Boxing','Athletics','Kung Fu','Taekwondo','CrossFit','Judo','Kickboxing','Wrestling','Archery','Fencing','Equestrian','Cycling','Weightlifting','Parkour'];
const COURT_SPORTS=['Volleyball','Beach Volleyball','Basketball','Padel','Tennis'];
function academyFields(input){
 const name=str(input.name,60,true),country=str(input.country,100,true),governorate=str(input.governorate,100,true),area=str(input.area,100,true);
 if(name.length<2||!Array.isArray(input.sports)||input.sports.length<1||input.sports.length>SPORTS.length||input.sports.some(s=>!SPORTS.includes(s))||new Set(input.sports).size!==input.sports.length)fail('INVALID_ACADEMY_FIELDS');
 return {name,country,governorate,area,sports:[...input.sports]};
}
function founder(input,admin=false){
 const name=str(input.name,100,true),email=str(input.email,254,true).toLowerCase(),username=input.username,number=phone(input.phone),gender=input.gender??null,birth=input.birth_date??null;
 if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||typeof username!=='string'||!/^\w{3,20}$/.test(username)||username!==username.toLowerCase()||
    !/^\$2[aby]\$1[012]\$[./A-Za-z0-9]{53}$/.test(input.passwordHash??'')||
    (!admin&&(!['male','female'].includes(gender)||!date(birth)||birth<'1900-01-01'||birth>new Date().toISOString().slice(0,10))))fail('INVALID_SIGNUP');
 return {name,email,username,phone:number,gender:admin?null:gender,birth:admin?null:birth,passwordHash:input.passwordHash};
}
const planValue=v=>{if(v==null)return null;if(!Number.isFinite(v)||v<0||piastres(v)>=10000000000)fail('INVALID_TRAINING_PRICE');return piastres(v)/100};
function prices(input={}){
 const monthly_sessions=input.monthly_sessions??null,monthly_price=planValue(input.monthly_price),tryout_price=planValue(input.tryout_price);
 if(monthly_sessions!==null&&(!Number.isInteger(monthly_sessions)||monthly_sessions<1||monthly_sessions>100)||(monthly_sessions===null)!==(monthly_price===null))fail('INVALID_TRAINING_PRICE');
 return {monthly_sessions,monthly_price,tryout_price};
}
const audit=(db,academy,actor,action,detail,now)=>db.prepare('INSERT INTO academy_audit_log(academy_id,actor_id,action,entity_id,details,created_at) VALUES(?,?,?,?,?,?)').bind(academy,actor,action,academy,JSON.stringify(detail),now);
function tokenHex(n){return Buffer.from(crypto.getRandomValues(new Uint8Array(n))).toString('hex')}
const registrationGuard=(db,s)=>check(db,"SELECT count(*) FROM playza_runtime_sessions s JOIN _playza_auth_users u ON u.id=s.user_id WHERE s.user_id=? AND s.token_hash=? AND s.revoked_at IS NULL AND json_extract(u.record_json,'$.deleted_at') IS NULL AND json_extract(u.record_json,'$.email_confirmed_at') IS NOT NULL AND lower(json_extract(u.record_json,'$.email'))=? AND (json_extract(u.record_json,'$.banned_until') IS NULL OR julianday(json_extract(u.record_json,'$.banned_until'))<=julianday('now')) AND coalesce(json_extract(u.record_json,'$.is_anonymous'),0)=0",s.account.id,s.hash,s.account.email.toLowerCase());
async function registerLimit(db,f,ip){
 if(!/^[a-f0-9]{64}$/.test(ip??''))fail('INVALID_SIGNUP');
 const window=Math.floor(Date.now()/900000),hash=await sha256(f.email),limits=await db.batch([
 db.prepare('DELETE FROM playza_runtime_login_limits WHERE bucket_start<?').bind(window-2),
 db.prepare("INSERT INTO playza_runtime_login_limits(bucket_key,bucket_start,attempts) VALUES(?,?,1) ON CONFLICT(bucket_key,bucket_start) DO UPDATE SET attempts=attempts+1 RETURNING attempts").bind('register-ip:'+ip,window),
 db.prepare("INSERT INTO playza_runtime_login_limits(bucket_key,bucket_start,attempts) VALUES(?,?,1) ON CONFLICT(bucket_key,bucket_start) DO UPDATE SET attempts=attempts+1 RETURNING attempts").bind('register-email:'+hash,window)]);
 if(limits[1].results[0].attempts>5||limits[2].results[0].attempts>3)fail('TOO_MANY_ATTEMPTS',429);
}

async function createSteps(db,bucket,{a,f,venues,academyId,userId,now,s,draftHash,plans,priceFields,details,tokenHash}){
 const platform=!!s, status=platform?'approved':'pending';
 const slug=(a.name.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'').slice(0,40).replace(/-$/,'')||'academy')+'-'+academyId.slice(0,12).replaceAll('-','');
 const invite=tokenHex(12).toUpperCase(),calendar=tokenHex(24),isTrial=platform?details.is_trial:true;
 const plan=platform?details.plan:'elite',trialEnds=isTrial?(details.trial_ends_at??new Date(Date.now()+30*86400000).toISOString()):null,publicStatus=platform&&details.is_public?1:0;
 const account={id:userId,email:f.email,encrypted_password:f.passwordHash,email_confirmed_at:null,confirmed_at:null,banned_until:null,deleted_at:null,is_anonymous:false,raw_app_meta_data:{provider:'email',providers:['email'],role:'admin'},raw_user_meta_data:{name:f.name,username:f.username}};
 const steps=[
  ...(platform?[registrationGuard(db,s)]:[]),
  check(db,"SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM _playza_auth_users WHERE lower(json_extract(record_json,'$.email'))=?) AND NOT EXISTS(SELECT 1 FROM profiles WHERE lower(email)=? OR lower(username)=?) THEN 1 ELSE 0 END",f.email,f.email,f.username),
  check(db,'SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM academies WHERE id=? OR slug=? OR invite_code=? OR calendar_token=?) THEN 1 ELSE 0 END',academyId,slug,invite,calendar),
  db.prepare('INSERT INTO academies(id,name,slug,description,country,governorate,area,invite_code,calendar_token,is_public,is_trial,trial_ends_at,created_at,plan,session_booking_enabled,platform_fee_percent,monthly_sessions,monthly_price,tryout_price) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').bind(academyId,a.name,slug,details.description??null,a.country,a.governorate,a.area,invite,calendar,publicStatus,Number(isTrial),trialEnds,now,plan,0,5,priceFields.monthly_sessions,priceFields.monthly_price,priceFields.tryout_price),
  db.prepare('INSERT INTO _playza_auth_users(id,record_json) VALUES(?,?)').bind(userId,JSON.stringify(account)),
  db.prepare("INSERT INTO profiles(id,email,name,username,phone,country,gender,birth_date,role,academy_id,is_active,member_plan,community_visible,availability_days,interested_sports,subscription_sessions,sessions_attended,join_date,created_at) VALUES(?,?,?,?,?,?,?,?,'admin',?,1,'free',0,'[]','[]',0,0,?,?)").bind(userId,f.email,f.name,f.username,f.phone,a.country,f.gender,f.birth,academyId,now.slice(0,10),now),
  db.prepare('INSERT INTO playza_native_academy_registrations(academy_id,founder_id,status,created_at,reviewed_at,reviewed_by) VALUES(?,?,?,?,?,?)').bind(academyId,userId,status,now,platform?now:null,platform?s.account.id:null),
  ...a.sports.map(sport=>db.prepare('INSERT INTO sports(id,academy_id,name,created_at) VALUES(?,?,?,?)').bind(crypto.randomUUID(),academyId,sport,now)),
  ...plans.map(p=>db.prepare('INSERT INTO membership_plans(id,academy_id,name,sessions_count,price,is_active,created_at) VALUES(?,?,?,?,?,1,?)').bind(crypto.randomUUID(),academyId,p.name,p.sessions_count,p.price,now)),
  audit(db,academyId,platform?s.account.id:userId,'academy_registered',{status},now)
 ];
 if(tokenHash)steps.push(db.prepare("INSERT INTO playza_runtime_sessions(token_hash,user_id,created_at,last_seen_at,provider) VALUES(?,?,?,?,'email')").bind(tokenHash,userId,now,now));
 if(!Array.isArray(venues)||venues.length>8)fail('INVALID_VENUES');
 const pool=new Set();
 for(const v of venues){
  if(!v||typeof v!=='object'||Array.isArray(v))fail('INVALID_VENUE');
  if(v.id){
   if(!uuid(v.id)||pool.has(v.id))fail('INVALID_COURT_CLAIM');pool.add(v.id);
   const existing=await db.prepare("SELECT id FROM venues WHERE id=? AND approval_status='approved'"+(platform?'':' AND academy_id IS NULL AND owner_profile_id IS NULL')).bind(v.id).first();
   if(!existing)fail('COURT_CLAIM_UNAVAILABLE',409);
   steps.push(check(db,"SELECT count(*) FROM venues WHERE id=? AND approval_status='approved'"+(platform?'':' AND academy_id IS NULL AND owner_profile_id IS NULL'),v.id),db.prepare('INSERT INTO playza_native_academy_pool_claims(academy_id,venue_id,status) VALUES(?,?,?)').bind(academyId,v.id,status));
   if(platform)steps.push(db.prepare('INSERT INTO academy_venues(academy_id,venue_id,created_at) VALUES(?,?,?)').bind(academyId,v.id,now));
   continue;
  }
  const venueId=crypto.randomUUID(),sport=COURT_SPORTS.find(x=>x.toLowerCase()===String(v.sport??'').toLowerCase());
  if(!sport)fail('INVALID_SPORT');
  const sportRow=await db.prepare('SELECT id FROM sports WHERE lower(name)=lower(?) ORDER BY id LIMIT 1').bind(sport).first();
  if(!sportRow)fail('SPORT_UNAVAILABLE');
  const patch={name:v.name,address:v.address??null,capacity:v.capacity??null,school_name:v.school_name??null,contact_phone:v.contact_phone??f.phone,country:v.country??a.country,governorate:v.governorate??a.governorate,area:v.area??a.area,sport_id:sportRow.id,location_link:v.location_link??null,rental_cost:v.rental_cost??null,rental_hours:v.rental_hours??1,court_count:v.court_count??1,photos:v.photos??[],cover_url:v.cover_url??null,court_availability:v.court_availability??[],unavailable_slots:v.unavailable_slots??[]};
  const n=await normalizedVenue(db,bucket,null,patch,venueId,draftHash,true),data={...n.out,id:venueId,academy_id:academyId,owner_profile_id:null,approval_status:'pending',review_missing_fields:'[]',blocked_dates:'[]',created_at:now};
  const keys=Object.keys(data);steps.push(...venuePhotoClaimSteps(db,n.claims,draftHash,venueId),db.prepare('INSERT INTO venues('+keys.join(',')+') VALUES('+keys.map(()=>'?').join(',')+')').bind(...keys.map(k=>data[k])));
 }
 if(steps.length>95)fail('ACADEMY_SETUP_TOO_LARGE');
 return {steps,account};
}
const defaults=()=>[{name:'Full',sessions_count:8,price:null},{name:'Half',sessions_count:4,price:null}];

export async function registerAcademy(db,bucket,input){
 const a=academyFields(input.academy??{}),f=founder(input);
 await registerLimit(db,f,input.ipHash);
 const academyId=crypto.randomUUID(),userId=crypto.randomUUID(),now=new Date().toISOString(),token=tokenHex(48),tokenHash=await sha256(token);
 const {steps,account}=await createSteps(db,bucket,{a,f,venues:input.academy.venues??[],academyId,userId,now,draftHash:input.draftHash,plans:defaults(),priceFields:prices(),details:{},tokenHash});
 try{await db.batch(steps)}catch{fail('ACADEMY_SIGNUP_CONFLICT',409)}
 return {token,user:publicUser(account),profile:profileJson(await db.prepare('SELECT * FROM profiles WHERE id=?').bind(userId).first(),account)};
}

export async function academyRegistrationAdmin(db,bucket,s,input){
 if(!isPlatformAdmin(s.account))fail('ADMIN_REQUIRED',403);
 if(input.action==='academy-venue-pool'){return {venues:(await rows(db,"SELECT v.id,v.name,v.address,v.country,v.governorate,v.area,v.court_count,v.unavailable_slots,v.academy_id,s.name sport_name,a.name academy_name FROM venues v LEFT JOIN sports s ON s.id=v.sport_id LEFT JOIN academies a ON a.id=v.academy_id WHERE v.approval_status='approved' ORDER BY v.name,v.id LIMIT 500")).map(v=>({...v,unavailable_slots:JSON.parse(v.unavailable_slots??'[]')}))};}
 if(input.action==='academy-registrations'){
  const requests=await rows(db,"SELECT r.academy_id,r.founder_id,r.status,r.created_at,r.review_note,a.name,a.country,a.governorate,a.area,p.name founder_name,p.email founder_email,p.phone founder_phone,(SELECT count(*) FROM playza_native_academy_pool_claims c WHERE c.academy_id=r.academy_id AND c.status='pending') pool_claims,(SELECT json_group_array(json_object('id',v.id,'name',v.name,'address',v.address,'country',v.country,'governorate',v.governorate,'area',v.area)) FROM playza_native_academy_pool_claims c JOIN venues v ON v.id=c.venue_id WHERE c.academy_id=r.academy_id AND c.status='pending') requested_courts FROM playza_native_academy_registrations r JOIN academies a ON a.id=r.academy_id JOIN profiles p ON p.id=r.founder_id WHERE r.status='pending' ORDER BY r.created_at,r.academy_id LIMIT 100");return {rows:requests.map(r=>({...r,requested_courts:JSON.parse(r.requested_courts??'[]')}))};
 }
 if(input.action==='review-academy-registration'){
  const id=input.academyId,note=str(input.note??null,1000),approve=input.approve;if(!uuid(id)||typeof approve!=='boolean'||!approve&&!note)fail('INVALID_REVIEW');
  const prior=await db.prepare('SELECT status FROM playza_native_academy_registrations WHERE academy_id=?').bind(id).first();if(!prior)fail('NOT_FOUND',404);
  const status=approve?'approved':'rejected';if(prior.status===status)return {ok:true,replayed:true};if(prior.status!=='pending')fail('ACADEMY_ALREADY_REVIEWED',409);
  const now=new Date().toISOString(),steps=[registrationGuard(db,s),check(db,"SELECT count(*) FROM playza_native_academy_registrations WHERE academy_id=? AND status='pending'",id),check(db,'SELECT count(*) FROM academies WHERE id=? AND is_public=0',id)];
  if(approve){
   const claims=await rows(db,"SELECT venue_id FROM playza_native_academy_pool_claims WHERE academy_id=? AND status='pending' ORDER BY venue_id",id);
   for(const c of claims)steps.push(check(db,"SELECT count(*) FROM venues WHERE id=? AND approval_status='approved' AND academy_id IS NULL AND owner_profile_id IS NULL",c.venue_id),db.prepare('INSERT INTO academy_venues(academy_id,venue_id,created_at) VALUES(?,?,?)').bind(id,c.venue_id,now));
  }
  steps.push(db.prepare("UPDATE playza_native_academy_pool_claims SET status=? WHERE academy_id=? AND status='pending'").bind(status,id),db.prepare('UPDATE playza_native_academy_registrations SET status=?,reviewed_by=?,reviewed_at=?,review_note=? WHERE academy_id=?').bind(status,s.account.id,now,note,id),db.prepare('UPDATE academies SET is_public=? WHERE id=?').bind(Number(approve),id),audit(db,id,s.account.id,'academy_registration_reviewed',{status},now));
  try{await db.batch(steps)}catch{fail('ACADEMY_REVIEW_CONFLICT',409)}
  return {ok:true};
 }
 if(input.action==='create-academy'){
  if(!uuid(input.requestId))fail('REQUEST_ID_REQUIRED');const a=academyFields(input),f=founder(input.founder??{},true),p=prices(input);
  if(!['starter','plus','elite'].includes(input.plan)||typeof input.is_trial!=='boolean'||typeof input.is_public!=='boolean')fail('INVALID_ACADEMY_FIELDS');
  let trial_ends_at=null;if(input.is_trial&&input.trial_ends_at!=null){if(typeof input.trial_ends_at!=='string'||!Number.isFinite(Date.parse(input.trial_ends_at))||Date.parse(input.trial_ends_at)<Date.now()||Date.parse(input.trial_ends_at)>Date.now()+366*86400000)fail('INVALID_TRIAL');trial_ends_at=new Date(input.trial_ends_at).toISOString()}
  const details={description:str(input.description,3000),plan:input.plan,is_trial:input.is_trial,is_public:input.is_public,trial_ends_at};
  const plans=(input.membership_plans??defaults());if(!Array.isArray(plans)||plans.length>20)fail('INVALID_PLAN');
  const normalized=plans.map(x=>{if(!x||!Number.isInteger(x.sessions_count)||x.sessions_count<1||x.sessions_count>100)fail('INVALID_PLAN');return {name:str(x.name,100,true),sessions_count:x.sessions_count,price:planValue(x.price)}});
  if(new Set(normalized.map(p=>p.name.toLowerCase())).size!==normalized.length)fail('INVALID_PLAN');
  // Hash only non-secret request data; the bcrypt hash is deliberately excluded
  // from replay identity because each retry uses a new salt. Never reset an
  // existing founder password during a replay.
  const {passwordHash,...identity}=f,hash=await sha256(JSON.stringify({a,identity,p,details,plans:normalized,venues:input.venues??[]}));
  const replay=()=>db.prepare('SELECT academy_id,actor_id,input_hash FROM playza_native_academy_platform_creates WHERE request_id=?').bind(input.requestId).first();
  const before=await replay();if(before){if(before.actor_id===s.account.id&&before.input_hash===hash)return {id:before.academy_id,replayed:true};fail('REQUEST_ID_REUSED',409)}
  const academyId=crypto.randomUUID(),userId=crypto.randomUUID(),now=new Date().toISOString(),{steps}=await createSteps(db,bucket,{a,f,venues:input.venues??[],academyId,userId,now,s,draftHash:input.draftHash,plans:normalized,priceFields:p,details});
  steps.push(db.prepare('INSERT INTO playza_native_academy_platform_creates VALUES(?,?,?,?)').bind(input.requestId,academyId,s.account.id,hash));
  try{await db.batch(steps)}catch{const prior=await replay();if(prior?.actor_id===s.account.id&&prior.input_hash===hash)return {id:prior.academy_id,replayed:true};fail('ACADEMY_CREATE_CONFLICT',409)}
  return {id:academyId};
 }
 fail('INVALID_ADMIN_ACTION');
}

export async function academySetup(db,s,input){
 const id=input.academyId;if(!uuid(id))fail('INVALID_ACADEMY');
 await requireAcademyPermission(db,s,id,'owner');
 if(input.action==='academy-setup-status'){
  const registration=await db.prepare('SELECT status,review_note FROM playza_native_academy_registrations WHERE academy_id=?').bind(id).first();
  return {registration:registration??null};
 }
 if(input.action!=='complete-academy-setup'||!uuid(input.requestId))fail('INVALID_SETUP');
 const p=prices(input.prices),coaches=input.coaches??[],slots=input.slots??[];
 if(!Array.isArray(coaches)||coaches.length>30||!Array.isArray(slots)||slots.length>30)fail('INVALID_SETUP');
 const cs=coaches.map(c=>({name:str(c.name,100,true),phone:c.phone?phone(c.phone):null,specialty:str(c.specialty??null,150)}));
 const ss=slots.map(x=>{if(!Number.isInteger(x.weekday)||x.weekday<0||x.weekday>6||typeof x.time!=='string'||!/^([01]\d|2[0-3]):[0-5]\d$/.test(x.time))fail('INVALID_SETUP');return {name:str(x.name,100,true),weekday:x.weekday,time:x.time}});
 if(new Set(ss.map(v=>v.weekday+':'+v.time)).size!==ss.length)fail('DUPLICATE_SCHEDULE_SLOT');
 const hash=await sha256(JSON.stringify({p,cs,ss})),replay=()=>db.prepare('SELECT academy_id,actor_id,input_hash FROM playza_native_academy_setup_requests WHERE request_id=?').bind(input.requestId).first(),before=await replay();
 if(before){if(before.academy_id===id&&before.actor_id===s.account.id&&before.input_hash===hash)return {ok:true,replayed:true};fail('REQUEST_ID_REUSED',409)}
 const now=new Date().toISOString(),old=await db.prepare('SELECT monthly_sessions,monthly_price,tryout_price FROM academies WHERE id=?').bind(id).first();if(!old)fail('NOT_FOUND',404);
 const steps=[academyPermissionGuard(db,s,id,'owner'),check(db,'SELECT count(*) FROM academies WHERE id=? AND monthly_sessions IS ? AND monthly_price IS ? AND tryout_price IS ?',id,old.monthly_sessions,old.monthly_price,old.tryout_price),
 db.prepare('UPDATE academies SET monthly_sessions=?,monthly_price=?,tryout_price=? WHERE id=?').bind(p.monthly_sessions,p.monthly_price,p.tryout_price,id)];
 for(const c of cs)steps.push(db.prepare("INSERT INTO coaches(id,academy_id,name,phone,specialty,is_active,created_at) SELECT ?,?,?,?,?,1,? WHERE NOT EXISTS(SELECT 1 FROM coaches WHERE academy_id=? AND name=? AND phone IS ? AND specialty IS ?)").bind(crypto.randomUUID(),id,c.name,c.phone,c.specialty,now,id,c.name,c.phone,c.specialty));
 for(const x of ss)steps.push(db.prepare("INSERT INTO schedule_templates(id,academy_id,name,weekday,time,created_at) SELECT ?,?,?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM schedule_templates WHERE academy_id=? AND weekday=? AND substr(time,1,5)=?)").bind(crypto.randomUUID(),id,x.name,x.weekday,x.time,now,id,x.weekday,x.time));
 steps.push(db.prepare('INSERT INTO playza_native_academy_setup_requests VALUES(?,?,?,?)').bind(input.requestId,id,s.account.id,hash),audit(db,id,s.account.id,'academy_setup_completed',{coaches:cs.length,slots:ss.length},now));
 try{await db.batch(steps)}catch{const prior=await replay();if(prior?.academy_id===id&&prior.actor_id===s.account.id&&prior.input_hash===hash)return {ok:true,replayed:true};fail('ACADEMY_SETUP_CONFLICT',409)}
 return {ok:true};
}

export async function publicAcademyMembership(db,s,input){
 const a=input.academyId,id=s.account.id;
 if(!uuid(a))fail('INVALID_ACADEMY');
 if(input.action==='join-public-academy'){
  const p=await db.prepare('SELECT academy_id,role,branch_id,subscription_sessions,sessions_attended FROM profiles WHERE id=?').bind(id).first();
  if(p?.role!=='member'||isPlatformAdmin(s.account)||['admin','playground_owner'].includes(s.account.raw_app_meta_data?.role))fail('MEMBER_REQUIRED',403);
  if(p.academy_id)return {joined:false};
  if(p.branch_id||Number(p.subscription_sessions??0)!==0||Number(p.sessions_attended??0)!==0)fail('ACADEMY_HISTORY_RECONCILIATION_REQUIRED',409);
  const available="EXISTS(SELECT 1 FROM academies a WHERE a.id=? AND a.is_public=1 AND NOT EXISTS(SELECT 1 FROM playza_native_academy_registrations r WHERE r.academy_id=a.id AND r.status<>'approved'))";
  if(!await db.prepare('SELECT 1 ok WHERE '+available).bind(a).first())fail('ACADEMY_NOT_FOUND',404);
  const now=new Date().toISOString();
  try{await db.batch([
   check(db,"SELECT count(*) FROM profiles p JOIN _playza_auth_users u ON u.id=p.id JOIN playza_runtime_sessions s ON s.user_id=u.id WHERE p.id=? AND p.role='member' AND p.academy_id IS NULL AND p.branch_id IS NULL AND coalesce(p.subscription_sessions,0)=0 AND coalesce(p.sessions_attended,0)=0 AND s.token_hash=? AND s.revoked_at IS NULL AND json_extract(u.record_json,'$.deleted_at') IS NULL AND (json_extract(u.record_json,'$.banned_until') IS NULL OR julianday(json_extract(u.record_json,'$.banned_until'))<=julianday('now')) AND coalesce(json_extract(u.record_json,'$.is_anonymous'),0)=0",id,s.hash),
   check(db,'SELECT CASE WHEN '+available+' THEN 1 ELSE 0 END',a),
   db.prepare('UPDATE profiles SET academy_id=?,is_active=0 WHERE id=? AND academy_id IS NULL AND role=\'member\'').bind(a,id),
   db.prepare("INSERT INTO playza_native_academy_join_requests(member_id,academy_id,status,created_at) VALUES(?,?,'pending',?)").bind(id,a,now)
  ])}catch{const current=await db.prepare('SELECT academy_id FROM profiles WHERE id=?').bind(id).first();if(current?.academy_id)return {joined:false};fail('ACADEMY_JOIN_CONFLICT',409)}
  return {joined:true};
 }
 await requireAcademyPermission(db,s,a,'owner');
 if(input.action==='pending-academy-members')return {rows:await rows(db,"SELECT q.member_id,q.created_at,p.name,p.email,p.phone FROM playza_native_academy_join_requests q JOIN profiles p ON p.id=q.member_id AND p.academy_id=q.academy_id AND p.role='member' AND p.is_active=0 WHERE q.academy_id=? AND q.status='pending' ORDER BY q.created_at,q.member_id LIMIT 100",a)};
 if(input.action==='approve-academy-member'){
  const m=input.memberId;if(!uuid(m))fail('INVALID_MEMBER');
  const prior=await db.prepare('SELECT status FROM playza_native_academy_join_requests WHERE member_id=? AND academy_id=?').bind(m,a).first();if(!prior)fail('NOT_FOUND',404);if(prior.status==='approved')return {ok:true,replayed:true};
  const now=new Date().toISOString();
  try{await db.batch([academyPermissionGuard(db,s,a,'owner'),check(db,"SELECT count(*) FROM profiles p JOIN playza_native_academy_join_requests q ON q.member_id=p.id AND q.academy_id=p.academy_id JOIN _playza_auth_users u ON u.id=p.id WHERE p.id=? AND p.academy_id=? AND p.role='member' AND p.is_active=0 AND q.status='pending' AND json_extract(u.record_json,'$.deleted_at') IS NULL AND (json_extract(u.record_json,'$.banned_until') IS NULL OR julianday(json_extract(u.record_json,'$.banned_until'))<=julianday('now'))",m,a),db.prepare("UPDATE profiles SET is_active=1 WHERE id=? AND academy_id=? AND role='member'").bind(m,a),db.prepare("UPDATE playza_native_academy_join_requests SET status='approved',reviewed_at=?,reviewed_by=? WHERE member_id=? AND academy_id=?").bind(now,id,m,a),audit(db,a,id,'academy_member_approved',{memberId:m},now)])}catch{fail('ACADEMY_MEMBER_REVIEW_CONFLICT',409)}
  return {ok:true};
 }
 fail('INVALID_ACTION');
}
