import {adminTrainingAssignment} from './admin-training-assignments.mjs';
import {ApiError,uuid,isPlatformAdmin,sha256,trustedOrganizerAttendanceSQL} from './security.mjs';
import {privateVenue,venueManager} from './venue-manager.mjs';
import {presentAcademyMedia,readVerifiedRawMedia} from './public-media.mjs';
import {trainingCatalog} from './training-catalog.mjs';
const fail=(code,status=400)=>{throw new ApiError(status,code)};
const check=(db,sql,...args)=>db.prepare('INSERT OR REPLACE INTO playza_runtime_assert(id,ok) VALUES(1,('+sql+'))').bind(...args);
const guard=(db,s)=>check(db,"SELECT count(*) FROM playza_runtime_sessions s JOIN _playza_auth_users u ON u.id=s.user_id WHERE s.user_id=? AND s.token_hash=? AND s.revoked_at IS NULL AND json_extract(u.record_json,'$.deleted_at') IS NULL AND json_extract(u.record_json,'$.email_confirmed_at') IS NOT NULL AND lower(json_extract(u.record_json,'$.email'))=? AND (json_extract(u.record_json,'$.banned_until') IS NULL OR julianday(json_extract(u.record_json,'$.banned_until'))<=julianday('now')) AND coalesce(json_extract(u.record_json,'$.is_anonymous'),0)=0",s.account.id,s.hash,s.account.email.toLowerCase());
const tables=['profiles','academies','friendly_games','friendly_game_participants','friendly_game_rent_payments','venues','venue_rentals','training_sessions','tournaments','tournament_participants','tournament_teams','tournament_team_members','tournament_matches','payments','attendance','academy_branches','membership_plans','sports','sport_settings','academy_training_bookings','academy_training_programs','plan_subscriptions'];
const jsonFields=['details','schedule','media','availability_days','interested_sports','blocked_dates','working_hours','unavailable_slots','court_availability','photos','review_missing_fields'];
const boolFields=['is_public','is_active','is_trial','session_booking_enabled','is_main','is_waitlisted','creation_payment_approved','host_pays','is_paid','is_present','is_completed','is_parent','community_visible','active','kickoff_remind_opt_in','notify_game_alerts','organizer_auto_confirmed'];
function shape(r){const result={...r};for(const k of jsonFields)if(k in r&&typeof r[k]==='string'){try{result[k]=JSON.parse(r[k]);}catch{result[k]=k==='details'?{}:[];}}for(const k of boolFields)if(k in r&&r[k]!==null)result[k]=!!r[k];return result}
async function all(db,table){
 const column=table==='sport_settings'?'sport':'id',cols=table==='profiles'?"p.*,json_extract(u.record_json,'$.email') account_email,json_extract(u.record_json,'$.banned_until') banned_until":table==='friendly_game_participants'?`p.*,CASE WHEN ${trustedOrganizerAttendanceSQL('p')} THEN 1 ELSE 0 END organizer_auto_confirmed`:'p.*',join=table==='profiles'?' LEFT JOIN _playza_auth_users u ON u.id=p.id':'';
 const records=[];let cursor='';
 for(;;){const {results}=await db.prepare(`SELECT ${cols} FROM ${table} p${join} WHERE p.${column}>? ORDER BY p.${column} LIMIT 1000`).bind(cursor).all();records.push(...results);if(records.length>5000)fail('ADMIN_PAGINATION_REQUIRED',409);if(results.length<1000)break;const next=results.at(-1)[column];if(next<=cursor)fail('ADMIN_CURSOR_INVALID',503);cursor=next;}
 return records;
}
const date=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v+'T00:00:00Z'))&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v;
const today=()=>new Date().toISOString().slice(0,10);
const text=(x,max,nullable=true)=>{if(x===null&&nullable)return null;if(typeof x!=='string'||x.trim().length>max||!nullable&&!x.trim())fail('INVALID_MEMBER_DETAILS');return x.trim()||null};
const memberFields=['name','nickname','phone','gender','birth_date','country','bio','join_date','is_active','member_plan','premium_expires_at'];
export async function platformRecords(db,bucket,s,input){
 if(!isPlatformAdmin(s.account))fail('ADMIN_REQUIRED',403);
 const action=input.action,now=new Date().toISOString();
 if(['admin-training-confirm','admin-training-assign'].includes(action))return adminTrainingAssignment(db,s,input);
 if(action==='records'){
  const records=Object.fromEntries(await Promise.all(tables.map(async t=>[t,await all(db,t)])));
  records.profiles=records.profiles.map(({checkin_code,avatar_url,...p})=>({...p,avatar_url:null}));
  const cache=new Map();records.academies=await Promise.all(records.academies.map(async({calendar_token,...a})=>({...await presentAcademyMedia(a,db,bucket,cache),calendar_token:null})));
  records.venues=records.venues.map(v=>privateVenue(v));
  const catalog=await trainingCatalog(db,{},Date.now(),true),slots=new Map(catalog.rows.map(p=>[p.id,p.slots]));
  records.academy_training_programs=records.academy_training_programs.map(p=>({...p,slots:slots.get(p.id)??[]}));
  for(const t of tables)records[t]=records[t].map(shape);
  return records;
 }
 if(action==='participant-receipt'){
  if(!uuid(input.id))fail('INVALID_PARTICIPANT');
  const r=await db.prepare("SELECT p.game_id,coalesce(p.pay_receipt_url,s.pay_receipt_url) receipt,CASE WHEN p.pay_receipt_url IS NOT NULL THEN p.member_id ELSE s.member_id END owner_id FROM friendly_game_participants p LEFT JOIN friendly_game_participants s ON s.id=p.sponsor_participant_id AND s.game_id=p.game_id WHERE p.id=?").bind(input.id).first();if(!r?.receipt||!uuid(r.owner_id)||!bucket)fail('RECEIPT_NOT_FOUND',404);
  const candidates=[r.receipt,r.receipt.startsWith('game-fee-receipts/')?r.receipt.slice('game-fee-receipts/'.length):'game-fee-receipts/'+r.receipt];
  const metadata=await db.prepare("SELECT u.*,h.sha256 FROM playza_runtime_uploads u JOIN playza_runtime_receipt_hashes h ON h.object_key=u.object_key AND h.owner_id=u.owner_id WHERE u.object_key IN (?,?) AND u.owner_id=? ORDER BY CASE WHEN u.object_key=? THEN 0 ELSE 1 END LIMIT 1").bind(...candidates,r.owner_id,r.receipt).first();
  if(!metadata||!['image/jpeg','image/png','image/webp'].includes(metadata.content_type)||metadata.byte_length<1||metadata.byte_length>5*1024*1024)fail('RECEIPT_NOT_FOUND',404);
  const obj=await bucket.get(metadata.object_key);if(!obj)fail('RECEIPT_NOT_FOUND',404);const bytes=typeof obj.arrayBuffer==='function'?new Uint8Array(await obj.arrayBuffer()):obj.body instanceof Uint8Array?obj.body:null;
  if(!bytes||bytes.length!==metadata.byte_length||await sha256(bytes)!==metadata.sha256)fail('RECEIPT_RECONCILIATION_REQUIRED',409);
  return new Response(bytes,{headers:{'content-type':metadata.content_type,'cache-control':'private,no-store','x-content-type-options':'nosniff','content-security-policy':"default-src 'none'",'content-disposition':'inline'}});
 }
 if(action==='venue'||action==='delete_venue'){
  if(action==='delete_venue'){
   const v=await db.prepare('SELECT name FROM venues WHERE id=?').bind(input.id??'').first();if(!v||input.confirmation!==v.name)fail('CONFIRM_VENUE_NAME',400);
   return venueManager(db,bucket,s,{action:'delete',venueId:input.id},readVerifiedRawMedia);
  }
  if(!uuid(input.requestId)||input.id&&!uuid(input.id))fail('REQUEST_ID_REQUIRED');
  const p={...input};delete p.action;delete p.id;delete p.requestId;delete p.draftHash;delete p.academy_id;
  if(Object.hasOwn(p,'city'))p.area=p.city??null;delete p.city;
  for(const k of Object.keys(p))if(p[k]===undefined)delete p[k];
  for(const k of ['school_name','address','contact_person','contact_phone','country','governorate','area','location_link'])if(k in p&&p[k]==='')p[k]=null;
  if(p.capacity===0)p.capacity=null; // source form treats empty/zero capacity as unspecified
  if(!input.id){
   if(!Array.isArray(p.working_hours)||!p.working_hours.length)fail('COURT_WORKING_HOURS_REQUIRED',400);
   p.court_availability=Array.from({length:p.court_count??1},(_,i)=>p.working_hours.map(w=>({...w,court_number:i+1}))).flat();
  }
  return venueManager(db,bucket,s,{action:'save',requestId:input.requestId,venueId:input.id??null,...(Object.hasOwn(input,'academy_id')?{academyId:input.academy_id??null}:{}),details:p,draftHash:input.draftHash??null},readVerifiedRawMedia);
 }
 if(action==='sport_setting'){
  if(typeof input.sport!=='string'||!input.sport.trim()||input.sport.length>80||!Number.isInteger(input.min_players)||input.min_players<2||input.min_players>30)fail('INVALID_SPORT_SETTING');
  const sport=input.sport.trim();
  try{await db.batch([guard(db,s),db.prepare('UPDATE sport_settings SET min_players=?,updated_at=? WHERE sport=?').bind(input.min_players,now,sport),db.prepare('INSERT INTO sport_settings(sport,min_players,updated_at) SELECT ?,?,? WHERE NOT EXISTS(SELECT 1 FROM sport_settings WHERE sport=?)').bind(sport,input.min_players,now,sport)]);}catch{fail('ADMIN_CONFLICT',409)}
  return {ok:true};
 }
 if(!uuid(input.id)||input.id===s.account.id)fail('INVALID_TARGET');
 if(action==='delete')fail('ACCOUNT_DELETION_RECONCILIATION_REQUIRED',409);
 if(action==='block'){
  if(typeof input.blocked!=='boolean')fail('INVALID_BLOCK');
  const target=await db.prepare('SELECT record_json FROM _playza_auth_users WHERE id=?').bind(input.id).first();if(!target)fail('LOGIN_ACCOUNT_REQUIRED',404);
  const account=JSON.parse(target.record_json);if(['mo.dowaik@gmail.com','nayra112002@gmail.com'].includes(account.email?.toLowerCase()))fail('ADMIN_ACCOUNT_PROTECTED',403);
  const banned=input.blocked?new Date(Date.now()+36500*86400000).toISOString():null;
  try{await db.batch([guard(db,s),check(db,'SELECT count(*) FROM _playza_auth_users WHERE id=? AND record_json IS ?',input.id,target.record_json),db.prepare("UPDATE _playza_auth_users SET record_json=json_set(record_json,'$.banned_until',?) WHERE id=?").bind(banned,input.id),...(input.blocked?[db.prepare('UPDATE playza_runtime_sessions SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL').bind(now,input.id)]:[])]);}catch{fail('ADMIN_CONFLICT',409)}
  return {ok:true};
 }
 const profile=await db.prepare("SELECT * FROM profiles WHERE id=? AND role='member'").bind(input.id).first();if(!profile)fail('MEMBER_REQUIRED',404);
 if(action==='member_attendance'){
  if(!uuid(input.attendance_id)||typeof input.is_present!=='boolean')fail('INVALID_ATTENDANCE');
  try{await db.batch([guard(db,s),check(db,'SELECT count(*) FROM attendance a JOIN training_sessions t ON t.id=a.session_id JOIN profiles p ON p.id=a.member_id WHERE a.id=? AND a.member_id=? AND p.role=\'member\' AND p.academy_id=t.academy_id',input.attendance_id,input.id),db.prepare('UPDATE attendance SET is_present=?,marked_at=? WHERE id=? AND member_id=?').bind(Number(input.is_present),now,input.attendance_id,input.id)]);}catch{fail('ATTENDANCE_CONFLICT',409)}return {ok:true};
 }
 if(action!=='member_details')fail('INVALID_ADMIN_ACTION');
 if(Object.keys(input).some(k=>!['action','id',...memberFields].includes(k))||memberFields.some(k=>!(k in input)))fail('INVALID_MEMBER_DETAILS');
 const p={name:text(input.name,100,false),nickname:text(input.nickname,100),phone:text(input.phone,40),gender:input.gender,birth_date:input.birth_date,country:text(input.country,100),bio:text(input.bio,2000),join_date:input.join_date,is_active:Number(input.is_active),member_plan:input.member_plan,premium_expires_at:input.premium_expires_at};
 if(![null,'male','female'].includes(p.gender)||p.birth_date!==null&&(!date(p.birth_date)||p.birth_date<'1900-01-01'||p.birth_date>today())||p.join_date!==null&&!date(p.join_date)||typeof input.is_active!=='boolean'||!['free','premium'].includes(p.member_plan)||p.premium_expires_at!==null&&(typeof p.premium_expires_at!=='string'||!Number.isFinite(Date.parse(p.premium_expires_at))))fail('INVALID_MEMBER_DETAILS');
 try{await db.batch([guard(db,s),check(db,"SELECT count(*) FROM profiles WHERE id=? AND role='member' AND "+memberFields.map(k=>k+' IS ?').join(' AND '),input.id,...memberFields.map(k=>profile[k])),db.prepare('UPDATE profiles SET '+memberFields.map(k=>k+'=?').join(',')+' WHERE id=?').bind(...memberFields.map(k=>p[k]),input.id)]);}catch{fail('MEMBER_UPDATE_CONFLICT',409)}return {ok:true};
}
