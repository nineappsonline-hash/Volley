import {ApiError,uuid,isPlatformAdmin,sha256} from './security.mjs';
import {accountRole} from './account.mjs';
import {piastres} from './games.mjs';
import {candidates} from './training-catalog.mjs';
import {prepareVenuePhotos,venuePhotoClaimSteps,managedPhotoPath,venueRefId,publicVenueAsset} from './venue-media.mjs';
const fail=(code,status=409)=>{throw new ApiError(status,code)};
const check=(db,sql,...args)=>db.prepare('INSERT OR REPLACE INTO playza_runtime_assert(id,ok) VALUES(1,('+sql+'))').bind(...args);
const now=()=>new Date().toISOString(),today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Cairo'}).format(new Date());
const live=(db,s,admin=false)=>check(db,`SELECT count(*) FROM playza_runtime_sessions x JOIN _playza_auth_users u ON u.id=x.user_id WHERE x.user_id=? AND x.token_hash=? AND x.revoked_at IS NULL AND json_extract(u.record_json,'$.deleted_at') IS NULL AND (json_extract(u.record_json,'$.banned_until') IS NULL OR julianday(json_extract(u.record_json,'$.banned_until'))<=julianday('now')) AND coalesce(json_extract(u.record_json,'$.is_anonymous'),0)=0${admin?" AND lower(json_extract(u.record_json,'$.email'))=? AND json_extract(u.record_json,'$.email_confirmed_at') IS NOT NULL":''}`,s.account.id,s.hash,...(admin?[s.account.email.toLowerCase()]:[]));
const arr=x=>{try{const v=typeof x==='string'?JSON.parse(x):x??[];if(Array.isArray(v))return v}catch{}fail('VENUE_DATA_RECONCILIATION_REQUIRED')};
const str=(v,n,required=false)=>{if(v===null&&!required)return null;if(typeof v!=='string'||v.trim().length>n||required&&!v.trim())fail('INVALID_VENUE',400);return v.trim()||null};
const int=(v,min,max,nullable=false)=>{if(v===null&&nullable)return null;if(!Number.isInteger(v)||v<min||v>max)fail('INVALID_VENUE',400);return v};
const clock=v=>typeof v==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(v);
const time=v=>clock(v?.slice(0,5))?Number(v.slice(0,2))*60+Number(v.slice(3,5)):null;
const date=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v+'T00:00:00Z'))&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v;
const CORRECTIONS={name:['name'],photos:['photos','cover_url'],sport:['sport_id'],address:['address'],location:['country','governorate','area'],directions:['location_link'],phone:['contact_phone'],price:['rental_cost','rental_hours'],courts:['court_count'],capacity:['capacity'],hours:['court_availability','working_hours']};
const ALLOWED=['name','address','lat','lng','capacity','sport_id','school_name','rental_cost','rental_hours','location_link','court_count','photos','cover_url','blocked_dates','working_hours','unavailable_slots','court_availability','contact_person','contact_phone','country','governorate','area'];
const scheduleFields=new Set(['blocked_dates','working_hours','unavailable_slots','court_availability']);
const scopeSQL="(v.owner_profile_id=? OR EXISTS(SELECT 1 FROM profiles p WHERE p.id=? AND p.role='admin' AND p.is_active=1 AND p.academy_id=v.academy_id))";
const rows=async(db,sql,...args)=>(await db.prepare(sql).bind(...args).all()).results;
export const privateVenue=v=>{const photos=arr(v.photos),cover=v.cover_url;return {...v,photos:photos.map((_,i)=>managedPhotoPath(v.id,'photo',i)),cover_url:cover?managedPhotoPath(v.id,'cover'):null,blocked_dates:arr(v.blocked_dates),working_hours:arr(v.working_hours),unavailable_slots:arr(v.unavailable_slots),court_availability:arr(v.court_availability),review_missing_fields:arr(v.review_missing_fields),sport:v.sport_name?{id:v.sport_id,name:v.sport_name}:null}};
function workingFromCourts(list){const a=[];for(let day=0;day<7;day++){const windows=list.filter(s=>s.weekday===day).map(s=>[s.start,s.end]).sort((a,b)=>a[0].localeCompare(b[0]));for(const w of windows){const prev=a.at(-1);if(prev?.weekday===day&&w[0]<=prev.end){if(w[1]>prev.end)prev.end=w[1]}else a.push({weekday:day,start:w[0],end:w[1]})}}return a}
function slots(value,perCourt,count){if(!Array.isArray(value)||value.length>700)fail('INVALID_HOURS',400);return value.map(x=>{if(!x||!Number.isInteger(x.weekday)||x.weekday<0||x.weekday>6||!clock(x.start)||!clock(x.end)||x.start>=x.end||perCourt&&(!Number.isInteger(x.court_number)||x.court_number<1||x.court_number>count))fail('INVALID_HOURS',400);return {weekday:x.weekday,start:x.start,end:x.end,...(perCourt?{court_number:x.court_number}:{})}})}
function blocked(value){if(!Array.isArray(value)||value.length>365)fail('INVALID_BLOCKED_DATES',400);return value.map(x=>{if(!x||!date(x.date)||x.all_day!==true&&(!clock(x.start)||!clock(x.end)||x.start>=x.end))fail('INVALID_BLOCKED_DATES',400);return {date:x.date,all_day:x.all_day===true,start:x.all_day?null:x.start,end:x.all_day?null:x.end}})}
export async function normalizedVenue(db,bucket,old,patch,id,draftHash,complete=false){
 if(!patch||typeof patch!=='object'||Array.isArray(patch)||Object.keys(patch).some(k=>!ALLOWED.includes(k)))fail('INVALID_VENUE_FIELDS',400);
 const out={},count=patch.court_count??old?.court_count??1;
 for(const [k,v] of Object.entries(patch)){
  if(k==='name')out[k]=str(v,150,true);
  else if(['address','school_name','contact_person','country','governorate','area'].includes(k))out[k]=str(v,k==='address'?500:150);
  else if(k==='contact_phone'){const p=str(v,40);if(p&&(!/^[+()0-9 .-]+$/.test(p)||p.replace(/\D/g,'').length<7||p.replace(/\D/g,'').length>15))fail('INVALID_PHONE',400);out[k]=p;}
  else if(k==='location_link'){const link=str(v,1000);if(link){let u;try{u=new URL(link)}catch{fail('INVALID_MAP_LINK',400)}if(!['http:','https:'].includes(u.protocol)||u.username||u.password||/\s/.test(link))fail('INVALID_MAP_LINK',400)}out[k]=link}
  else if(k==='lat'||k==='lng'){if(v!==null&&(!Number.isFinite(v)||Math.abs(v)>(k==='lat'?90:180)))fail('INVALID_LOCATION',400);out[k]=v}
  else if(k==='capacity')out[k]=int(v,1,10000,true);
  else if(k==='court_count')out[k]=int(v,1,100);
  else if(k==='rental_cost'){if(v===null)out[k]=null;else{const p=piastres(v);if(p>1000000000)fail('INVALID_PRICE',400);out[k]=p/100}}
  else if(k==='rental_hours'){if(v!==null&&(!Number.isFinite(v)||v<=0||v>24||Math.abs(v*60-Math.round(v*60))>1e-6))fail('INVALID_RENT_HOURS',400);out[k]=v}
  else if(k==='sport_id'){if(v!==null&&(!uuid(v)||!await db.prepare('SELECT id FROM sports WHERE id=?').bind(v).first()))fail('INVALID_SPORT',400);out[k]=v}
  else if(k==='blocked_dates')out[k]=JSON.stringify(blocked(v));
  else if(k==='court_availability')out[k]=JSON.stringify(slots(v,true,count));
  else if(k==='working_hours'||k==='unavailable_slots')out[k]=JSON.stringify(slots(v,false,count));
 }
 let claims=[];
 if(patch.photos!==undefined||patch.cover_url!==undefined||!old){const photo=await prepareVenuePhotos(db,bucket,old,patch,id,draftHash);out.photos=photo.photos;out.cover_url=photo.cover_url;claims=photo.claims}
 if(out.court_availability!==undefined){out.working_hours=JSON.stringify(workingFromCourts(arr(out.court_availability)))}
 const merged={...old,...out,court_count:count};
 if(complete){
  if(!merged.name||!merged.address||!merged.sport_id||!merged.country||!merged.governorate||!merged.area||!merged.location_link||!merged.contact_phone||merged.rental_cost===null||merged.rental_cost===undefined||!(merged.rental_hours>0)||!arr(merged.court_availability).length||!merged.cover_url&&!arr(merged.photos).length)fail('COURT_INFORMATION_REQUIRED',400);
  slots(arr(merged.court_availability),true,count);
 }
 return {out,claims,merged};
}
const occupancySQL=`SELECT * FROM (
 SELECT 'game' kind,id ref,game_date day,start_time start,NULL end,coalesce(duration_hours,1)*60 minutes,coalesce(court_number,1) court FROM friendly_games WHERE playground_id=? AND game_date>=? AND coalesce(status,'')<>'cancelled'
 UNION ALL SELECT 'rent',id,rental_date,start_time,NULL,hours*60,coalesce(court_number,1) FROM venue_rentals WHERE venue_id=? AND rental_date>=?
 UNION ALL SELECT 'session',id,date,time,NULL,duration_minutes,coalesce(court_number,1) FROM training_sessions WHERE venue_id=? AND date>=? AND coalesce(status,'')<>'canceled'
 UNION ALL SELECT 'program',b.id,bs.session_date,bs.starts_at,bs.ends_at,NULL,coalesce(bs.court_number,1) FROM academy_training_booking_sessions bs JOIN academy_training_programs p ON p.id=bs.program_id JOIN academy_training_bookings b ON b.id=bs.booking_id WHERE p.venue_id=? AND bs.session_date>=? AND (b.status IN('submitted','approved') OR (b.status='awaiting_payment' AND julianday(b.hold_until)>julianday(?)))
 ) ORDER BY kind,ref,day,start,end,minutes,court`;
async function occupancyGuard(db,venue,revised){
 const d=today(),at=now(),args=[...Array.from({length:4},()=>[venue,d]).flat(),at],q='SELECT json_group_array(json_array(kind,ref,day,start,end,minutes,court)) snapshot FROM ('+occupancySQL+')';
 const raw=(await db.prepare(q).bind(...args).first()).snapshot;
 const data=JSON.parse(raw??'[]');if(data.length>500)fail('EXISTING_BOOKINGS_RECONCILIATION_REQUIRED');
 for(const [kind,ref,day,start,end,minutes,court] of data){const st=time(start),en=end?time(end):st===null?null:st+minutes;if(st===null||!Number.isFinite(en)||en<=st||!candidates(revised,day,st,en).includes(court))fail('EXISTING_BOOKING_CONFLICT')}
 return check(db,'SELECT CASE WHEN ('+q+')=? THEN 1 ELSE 0 END',...args,raw);
}
const references=[['academy_training_programs','venue_id'],['academy_venues','venue_id'],['court_owner_payouts','venue_id'],['friendly_games','playground_id'],['playground_ratings','venue_id'],['recurring_schedules','venue_id'],['schedule_templates','venue_id'],['teams','venue_id'],['tournament_matches','venue_id'],['tournaments','venue_id'],['training_sessions','venue_id'],['venue_rentals','venue_id']];
async function access(db,s,id){if(!uuid(id))fail('INVALID_VENUE',400);const admin=isPlatformAdmin(s.account),uid=s.account.id;const v=await db.prepare('SELECT v.*,s.name sport_name FROM venues v LEFT JOIN sports s ON s.id=v.sport_id WHERE v.id=?'+(admin?'':' AND '+scopeSQL)).bind(id,...(admin?[]:[uid,uid])).first();if(!v)fail('NOT_FOUND',404);return v}
const version=(db,s,v,admin=false,keys=ALLOWED)=>check(db,'SELECT count(*) FROM venues v WHERE v.id=? AND v.owner_profile_id IS ? AND v.academy_id IS ? AND v.approval_status IS ? AND v.review_missing_fields IS ? AND '+keys.map(k=>'v.'+k+' IS ?').join(' AND ')+(admin?'':' AND '+scopeSQL),v.id,v.owner_profile_id,v.academy_id,v.approval_status,v.review_missing_fields,...keys.map(k=>v[k]),...(admin?[]:[s.account.id,s.account.id]));
export async function venueManager(db,bucket,s,input,readLegacy){
 const uid=s.account.id,admin=isPlatformAdmin(s.account),action=input.action;
 if(action==='owner-application')return {owner:await db.prepare('SELECT * FROM playground_owners WHERE profile_id=?').bind(uid).first()??null};
 if(action==='owner-venues'){const list=await rows(db,'SELECT v.*,s.name sport_name FROM venues v LEFT JOIN sports s ON s.id=v.sport_id WHERE v.owner_profile_id=? ORDER BY v.name,v.id LIMIT 500',uid);return {venues:list.map(privateVenue)}}
 if(action==='managed-venues'||action==='pending-venues'){
  if(action==='pending-venues'&&!admin)fail('ADMIN_REQUIRED',403);const list=await rows(db,'SELECT v.*,s.name sport_name FROM venues v LEFT JOIN sports s ON s.id=v.sport_id WHERE '+(action==='pending-venues'?"v.approval_status='pending'":admin?'1=1':scopeSQL)+' ORDER BY v.name,v.id LIMIT 500',...(action==='managed-venues'&&!admin?[uid,uid]:[]));return {venues:list.map(privateVenue)}
 }
 if(action==='owner-approvals'){
  if(!admin)fail('ADMIN_REQUIRED',403);
  const owners=await rows(db,"SELECT o.*,p.name profile_name,p.email profile_email,p.phone profile_phone FROM playground_owners o JOIN profiles p ON p.id=o.profile_id WHERE o.status='pending' ORDER BY o.created_at,o.id LIMIT 100");
  return {owners:await Promise.all(owners.map(async({profile_name,profile_email,profile_phone,...o})=>({ ...o,profiles:{name:profile_name,email:profile_email,phone:profile_phone,avatar_url:null},venues:(await rows(db,"SELECT v.*,s.name sport_name FROM venues v LEFT JOIN sports s ON s.id=v.sport_id WHERE v.owner_profile_id=? OR EXISTS(SELECT 1 FROM playza_native_owner_claims c WHERE c.venue_id=v.id AND c.owner_id=? AND c.status='pending') ORDER BY v.name,v.id LIMIT 50",o.profile_id,o.id)).map(privateVenue)})))};
 }
 if(action==='review-owner'){
  if(!admin)fail('ADMIN_REQUIRED',403);if(!uuid(input.ownerId)||typeof input.approve!=='boolean')fail('INVALID_REVIEW',400);const note=str(input.note??null,2000);if(!input.approve&&!note)fail('REVIEW_REASON_REQUIRED',400);
  const o=await db.prepare('SELECT * FROM playground_owners WHERE id=?').bind(input.ownerId).first();if(!o)fail('NOT_FOUND',404);const status=input.approve?'approved':'rejected';if(o.status===status)return {ok:true,replayed:true};if(o.status!=='pending')fail('OWNER_ALREADY_REVIEWED');
  const claims=await rows(db,"SELECT c.venue_id,v.owner_profile_id,v.academy_id,v.approval_status FROM playza_native_owner_claims c JOIN venues v ON v.id=c.venue_id WHERE c.owner_id=? AND c.status='pending' ORDER BY c.venue_id",o.id),steps=[live(db,s,true),check(db,"SELECT count(*) FROM playground_owners WHERE id=? AND profile_id=? AND status='pending'",o.id,o.profile_id)];
  if(input.approve)for(const c of claims){
   // Claim only an unowned pool court; future liabilities must be reconciled
   // before assigning payment recipient ownership.
   steps.push(check(db,"SELECT count(*) FROM venues WHERE id=? AND owner_profile_id IS NULL AND academy_id IS NULL AND approval_status='approved'",c.venue_id),check(db,'SELECT CASE WHEN count(*)=0 THEN 1 ELSE 0 END FROM ('+occupancySQL+')',...Array.from({length:4},()=>[c.venue_id,today()]).flat(),now()),db.prepare('UPDATE venues SET owner_profile_id=? WHERE id=? AND owner_profile_id IS NULL AND academy_id IS NULL').bind(o.profile_id,c.venue_id));
  }
  steps.push(db.prepare('UPDATE playza_native_owner_claims SET status=? WHERE owner_id=? AND status=\'pending\'').bind(status,o.id),db.prepare('UPDATE playground_owners SET status=?,approved_by=?,approved_at=?,review_note=? WHERE id=?').bind(status,uid,now(),note,o.id));try{await db.batch(steps)}catch{fail('OWNER_CLAIM_RECONCILIATION_REQUIRED')}return {ok:true};
 }
 if(action==='photo'){const id=input.venueId,slot=input.slot;let v;try{v=await access(db,s,id)}catch(e){if(!admin)throw e;throw e}let raw;if(slot==='cover')raw=v.cover_url;else if(slot==='photo'&&Number.isInteger(input.index)&&input.index>=0&&input.index<100)raw=arr(v.photos)[input.index];else fail('NOT_FOUND',404);return venueRefId(raw)?publicVenueAsset(db,bucket,id,raw):readLegacy(db,bucket,raw,'venue-photos')}
 if(action==='review-venue'){
  if(!admin)fail('ADMIN_REQUIRED',403);const v=await access(db,s,input.venueId),status=input.approve===true?'approved':input.approve===false?'rejected':null,fields=input.fields??[],note=str(input.note??null,2000);
  if(!status||!Array.isArray(fields)||fields.some(k=>!Object.hasOwn(CORRECTIONS,k))||status==='rejected'&&!fields.length)fail('INVALID_REVIEW',400);
  if(v.approval_status===status)return {ok:true,replayed:true};if(v.approval_status!=='pending')fail('VENUE_ALREADY_REVIEWED');
  const steps=[live(db,s,true),version(db,s,v,true)];
  if(status==='approved'&&v.owner_profile_id)steps.push(check(db,"SELECT count(*) FROM playground_owners WHERE profile_id=? AND status='approved'",v.owner_profile_id));
  if(status==='approved'){
   await normalizedVenue(db,bucket,v,{},v.id,null,true);
   const link=String(v.location_link??''),phone=String(v.contact_phone??'');
   if(!/^https?:\/\/[^\s]+$/i.test(link)||!/^\d{7,15}$/.test(phone.replace(/\D/g,''))||!/^\+?[()0-9 .-]+$/.test(phone)||!Number.isFinite(v.rental_cost)||v.rental_cost<0||!Number.isFinite(v.rental_hours)||!uuid(v.sport_id))fail('COURT_INFORMATION_REQUIRED',400);
   let available=false;for(const raw of [v.cover_url,...arr(v.photos)].filter(Boolean)){try{const r=venueRefId(raw)?await publicVenueAsset(db,bucket,v.id,raw):await readLegacy(db,bucket,raw,'venue-photos');if(r.ok){available=true;break}}catch{}}
   if(!available)fail('VERIFIED_COURT_PHOTO_REQUIRED',400);
  }
  steps.push(db.prepare('UPDATE venues SET approval_status=?,review_missing_fields=?,review_note=? WHERE id=?').bind(status,JSON.stringify(status==='approved'?[]:[...new Set(fields)]),status==='approved'?null:note,v.id));
  try{await db.batch(steps)}catch{fail('VENUE_REVIEW_CONFLICT')}return {ok:true};
 }
 if(action==='delete'){
  const v=await access(db,s,input.venueId);const steps=[live(db,s,admin),version(db,s,v,admin),check(db,'SELECT CASE WHEN '+references.map(([t,c])=>`NOT EXISTS(SELECT 1 FROM ${t} WHERE ${c}=?)`).join(' AND ')+' THEN 1 ELSE 0 END',...references.map(()=>v.id)),check(db,'SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM playza_native_owner_claims WHERE venue_id=?) THEN 1 ELSE 0 END',v.id),db.prepare('DELETE FROM venues WHERE id=?').bind(v.id)];
  try{await db.batch(steps)}catch{fail('VENUE_IN_USE')}return {ok:true};
 }
 if(action!=='save'&&action!=='correction')fail('INVALID_ACTION',400);
 const requestId=input.requestId,v=input.venueId?await access(db,s,input.venueId):null,id=v?.id??requestId;
 if(!uuid(id)||!uuid(requestId))fail('REQUEST_ID_REQUIRED',400);
 let owner=v?.owner_profile_id??null,academy=v?.academy_id??null;const p=await db.prepare('SELECT academy_id,role,is_active FROM profiles WHERE id=?').bind(uid).first();
 if(!v){
  if(admin){owner=input.ownerProfileId??null;academy=input.academyId??null;if(owner&&academy)fail('INVALID_VENUE_SCOPE',400)}
  else if(accountRole(s.account)==='playground_owner'){owner=uid;academy=null}
  else if(p?.role==='admin'&&p.is_active&&uuid(p.academy_id)){academy=p.academy_id;owner=null}
  else fail('VENUE_MANAGEMENT_REQUIRED',403);
 }
 if(v&&admin&&Object.hasOwn(input,'academyId')&&input.academyId!==v.academy_id){if(v.owner_profile_id)fail('VENUE_SCOPE_RECONCILIATION_REQUIRED');academy=input.academyId??null;}
 if(owner!==null&&!uuid(owner)||academy!==null&&!uuid(academy))fail('INVALID_VENUE_SCOPE',400);
 const patch=input.details??{},hash=await sha256(JSON.stringify({venue:v?.id??null,owner,academy,action,patch}));
 const prior=await db.prepare('SELECT user_id,venue_id,input_hash FROM playza_native_venue_requests WHERE request_id=?').bind(requestId).first();if(prior){if(prior.user_id===uid&&prior.input_hash===hash)return {id:prior.venue_id,replayed:true};fail('REQUEST_ID_REUSED')}
 if(v?.approval_status==='rejected'&&!admin){if(action!=='correction')fail('REQUESTED_CORRECTIONS_REQUIRED');const allowed=arr(v.review_missing_fields).flatMap(x=>CORRECTIONS[x]??[]);if(!allowed.length||Object.keys(patch).some(k=>!allowed.includes(k)))fail('CORRECTION_FIELDS_ONLY',403)}
 else if(action==='correction')fail('CORRECTIONS_NOT_REQUIRED');
 const n=await normalizedVenue(db,bucket,v,patch,id,input.draftHash,!v||action==='correction'),keys=Object.keys(n.out).filter(k=>n.out[k]!==v?.[k]),changedListing=keys.some(k=>!scheduleFields.has(k)),status=v?(admin?v.approval_status:changedListing||action==='correction'?'pending':v.approval_status):(admin&&!owner?'approved':'pending');
 const steps=[live(db,s,admin)];
 if(v){steps.push(version(db,s,v,admin));if(academy!==v.academy_id){if(academy)steps.push(check(db,'SELECT count(*) FROM academies WHERE id=?',academy));steps.push(check(db,'SELECT CASE WHEN '+references.map(([t,c])=>`NOT EXISTS(SELECT 1 FROM ${t} WHERE ${c}=?)`).join(' AND ')+' THEN 1 ELSE 0 END',...references.map(()=>v.id)),db.prepare('UPDATE venues SET academy_id=? WHERE id=?').bind(academy,v.id));}if(keys.some(k=>scheduleFields.has(k)||k==='court_count'))steps.push(await occupancyGuard(db,v.id,n.merged));}
 else{if(owner)steps.push(check(db,"SELECT count(*) FROM playground_owners WHERE profile_id=? AND status IN('approved','pending')",owner));if(academy)steps.push(check(db,'SELECT count(*) FROM academies WHERE id=?',academy));if(!admin&&academy)steps.push(check(db,"SELECT count(*) FROM profiles WHERE id=? AND academy_id=? AND role='admin' AND is_active=1",uid,academy));}
 steps.push(...venuePhotoClaimSteps(db,n.claims,input.draftHash,id));
 if(v){if(keys.length)steps.push(db.prepare('UPDATE venues SET '+keys.map(k=>k+'=?').join(',')+',approval_status=?,review_missing_fields=?,review_note=? WHERE id=?').bind(...keys.map(k=>n.out[k]),status,status==='pending'?'[]':v.review_missing_fields,status==='pending'?null:v.review_note,id));}
 else{const data={...n.out,court_count:n.merged.court_count,unavailable_slots:n.out.unavailable_slots??'[]',blocked_dates:n.out.blocked_dates??'[]',owner_profile_id:owner,academy_id:academy,approval_status:status,review_missing_fields:'[]',created_at:now(),id};const k=Object.keys(data);steps.push(db.prepare('INSERT INTO venues('+k.join(',')+') VALUES('+k.map(()=>'?').join(',')+')').bind(...k.map(k=>data[k])))}
 steps.push(db.prepare('INSERT INTO playza_native_venue_requests(request_id,user_id,venue_id,input_hash) VALUES(?,?,?,?)').bind(requestId,uid,id,hash));
 try{await db.batch(steps)}catch{fail('VENUE_SAVE_CONFLICT')}return {id};
}
