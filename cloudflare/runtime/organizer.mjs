import {ApiError,uuid,sha256,accountAllowed} from './security.mjs';
import {cairoStart,piastres} from './games.mjs';
const fail=(code,status=409)=>{throw new ApiError(status,code);};
const assert=(db,sql,...args)=>db.prepare('INSERT OR REPLACE INTO playza_runtime_assert(id,ok) VALUES(1,('+sql+'))').bind(...args);
const active="json_extract(u.record_json,'$.deleted_at') IS NULL AND (json_extract(u.record_json,'$.banned_until') IS NULL OR julianday(json_extract(u.record_json,'$.banned_until'))<=julianday('now')) AND coalesce(json_extract(u.record_json,'$.is_anonymous'),0)=0";
const sessionGuard=(db,s)=>assert(db,`SELECT count(*) FROM playza_runtime_sessions s JOIN _playza_auth_users u ON u.id=s.user_id WHERE s.user_id=? AND s.token_hash=? AND s.revoked_at IS NULL AND ${active}`,s.account.id,s.hash);
// Preserve the original trusted publication exception, narrowly pinned to
// both the verified account ID and email. This never approves a payment.
const TRUSTED_ACCOUNT_ID='0f83e860-d46d-459b-ae66-5801c38fbc96';
const TRUSTED_ACCOUNT_EMAIL='zaitandfilter@gmail.com';
const trustedPublication=account=>accountAllowed(account)&&account.id===TRUSTED_ACCOUNT_ID&&account.email?.toLowerCase()===TRUSTED_ACCOUNT_EMAIL&&!!account.email_confirmed_at;
const trustedAccountSQL=`u.id=? AND lower(json_extract(u.record_json,'$.email'))=? AND json_extract(u.record_json,'$.email_confirmed_at') IS NOT NULL AND ${active}`;
const trustedGuard=(db)=>assert(db,'SELECT count(*) FROM _playza_auth_users u WHERE '+trustedAccountSQL,TRUSTED_ACCOUNT_ID,TRUSTED_ACCOUNT_EMAIL);
const fixed={tennis:2,padel:2,basketball:8,volleyball:10,'beach volleyball':8};
const clean=(v,max)=>typeof v==='string'&&v.trim().length<=max?v.trim():null;
const validTime=t=>typeof t==='string'&&/^(?:[01]\d|2[0-3]):[0-5]\d(?::00)?$/.test(t);
const minute=t=>{if(t==='24:00')return 1440;if(!validTime(t))fail('VENUE_AVAILABILITY_RECONCILIATION_REQUIRED');return Number(t.slice(0,2))*60+Number(t.slice(3,5));};
const list=v=>{try{const a=v==null?[]:JSON.parse(v);if(!Array.isArray(a))throw Error();return a;}catch{fail('VENUE_AVAILABILITY_RECONCILIATION_REQUIRED');}};
const overlap=(a,b,c,d)=>a<d&&c<b;
const slot=(w)=>{if(!w||!Number.isInteger(w.weekday)||w.weekday<0||w.weekday>6)fail('VENUE_AVAILABILITY_RECONCILIATION_REQUIRED');const a=minute(w.start),b=minute(w.end);if(a>=b)fail('VENUE_AVAILABILITY_RECONCILIATION_REQUIRED');return [a,b];};
async function venueQuote(db,id,hours){
 if(!uuid(id)||!Number.isFinite(hours)||hours<=0||hours>24||Math.abs(hours*60-Math.round(hours*60))>1e-7)fail('INVALID_GAME',400);
 const venue=await db.prepare("SELECT v.*,s.name AS sport_name FROM venues v JOIN sports s ON s.id=v.sport_id WHERE v.id=? AND v.approval_status='approved'").bind(id).first();
 if(!venue)fail('VENUE_UNAVAILABLE');
 const n=fixed[venue.sport_name?.trim().toLowerCase()];if(!n)fail('SPORT_NOT_SUPPORTED');
 const rate=Number(venue.rental_cost);
 if(venue.rental_cost===null||!Number.isFinite(rate)||rate<0)fail('VENUE_PRICE_UNAVAILABLE');
 // Authoritative production price_court_game trigger uses 20 EGP, while old
 // court_booking_quote incorrectly shows 25. Match actual stored pricing v2.
 const rental=Math.round((rate*hours+Number.EPSILON)*100);
 const perPlayer=Math.round(rental/n)+2000,fullCourt=rental+2000*n;
 if(!Number.isSafeInteger(rental)||perPlayer*n>1000000000||fullCourt>1000000000)fail('INVALID_PRICE');
 return {venue,n,rental,perPlayer,fullCourt};
}
export async function nativeCourtQuote(db,input){
 if(!input||Object.keys(input).some(k=>!['venueId','hours'].includes(k)))fail('INVALID_GAME',400);
 const q=await venueQuote(db,input.venueId,input.hours);
 return {per_player:q.perPlayer/100,full_court:q.fullCourt/100,minimum_players:q.n,hours:input.hours};
}
// Re-run the cross-table occupancy predicate in the D1 transaction. Unknown
// or malformed existing booking times block that court rather than overbook.
const mins=col=>"(CAST(substr("+col+",1,2) AS INTEGER)*60+CAST(substr("+col+",4,2) AS INTEGER))";
const clash=(time,length)=>`(${time} IS NULL OR ${length} IS NULL OR (${mins(time)}<? AND ?<${mins(time)}+${length}))`;
const occupancySQL=`SELECT CASE WHEN
 NOT EXISTS(SELECT 1 FROM friendly_games f WHERE f.playground_id=? AND f.game_date=? AND coalesce(f.status,'')<>'cancelled' AND coalesce(f.court_number,1)=? AND ${clash('f.start_time','coalesce(f.duration_hours,1)*60')})
 AND NOT EXISTS(SELECT 1 FROM venue_rentals r WHERE r.venue_id=? AND r.rental_date=? AND coalesce(r.court_number,1)=? AND ${clash('r.start_time','r.hours*60')})
 AND NOT EXISTS(SELECT 1 FROM training_sessions s WHERE s.venue_id=? AND s.date=? AND coalesce(s.status,'')<>'canceled' AND coalesce(s.court_number,1)=? AND ${clash('s.time','s.duration_minutes')})
 AND NOT EXISTS(SELECT 1 FROM academy_training_booking_sessions bs JOIN academy_training_bookings b ON b.id=bs.booking_id JOIN academy_training_programs p ON p.id=bs.program_id WHERE p.venue_id=? AND bs.session_date=? AND coalesce(bs.court_number,1)=? AND (b.status IN('submitted','approved') OR (b.status='awaiting_payment' AND julianday(b.hold_until)>julianday('now'))) AND (bs.starts_at IS NULL OR bs.ends_at IS NULL OR (${mins('bs.starts_at')}<? AND ?<${mins('bs.ends_at')})))
 THEN 1 ELSE 0 END`;
const occupancyArgs=(venue,date,court,start,end)=>Array.from({length:4},()=>[venue,date,court,end,start]).flat();
function availableCourts(v,date,start,end){
 const total=v.court_count;if(!Number.isInteger(total)||total<1||total>100)fail('VENUE_AVAILABILITY_RECONCILIATION_REQUIRED');
 const weekday=new Date(date+'T00:00:00Z').getUTCDay();
 const hours=list(v.working_hours),blocked=list(v.unavailable_slots),courtHours=list(v.court_availability),dates=list(v.blocked_dates);
 for(const w of [...hours,...blocked,...courtHours])slot(w);
 const fits=w=>{const [a,b]=slot(w);return w.weekday===weekday&&start>=a&&end<=b;};
 if(hours.length&&!hours.some(fits)||!hours.length&&(start<360||end>1440))return [];
 if(blocked.some(w=>{const [a,b]=slot(w);return w.weekday===weekday&&overlap(start,end,a,b);}))return [];
 for(const d of dates){if(!d||typeof d.date!=='string')fail('VENUE_AVAILABILITY_RECONCILIATION_REQUIRED');if(d.date!==date)continue;
   if(d.all_day===true||d.all_day==='true')return [];
   const a=minute(d.start),b=minute(d.end);if(a>=b)fail('VENUE_AVAILABILITY_RECONCILIATION_REQUIRED');if(overlap(start,end,a,b))return [];
 }
 for(const w of courtHours)if(!Number.isInteger(w.court_number)||w.court_number<1||w.court_number>total)fail('VENUE_AVAILABILITY_RECONCILIATION_REQUIRED');
 return Array.from({length:total},(_,i)=>i+1).filter(c=>!courtHours.length||courtHours.some(w=>w.court_number===c&&fits(w)));
}
export async function nativeCreateGame(db,session,input){
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!['requestId','title','sport','playgroundId','game_date','start_time','max_players','min_players','duration_hours','skill_level','description','is_public','recurrence','gender','min_age','max_age','hostPays'].includes(k)))fail('INVALID_GAME',400);
 const uid=session.account.id,mayPublishImmediately=trustedPublication(session.account),title=clean(input.title,150),sport=clean(input.sport,80),description=clean(input.description??'',2000),hours=input.duration_hours;
 const {requestId,game_date:date,start_time:time,max_players:max,min_players:min,gender='mixed',min_age:ageMin=null,max_age:ageMax=null,hostPays=false,is_public:pub=true}=input;
 if(!uuid(requestId)||!title||!sport||description===null||!validTime(time)||!Number.isInteger(min)||min<2||!Number.isInteger(max)||max<min||max>200||!['mixed','male','female'].includes(gender)||![ageMin,ageMax].every(a=>a===null||Number.isInteger(a)&&a>=0&&a<=120)||ageMin!==null&&ageMax!==null&&ageMin>ageMax||typeof hostPays!=='boolean'||typeof pub!=='boolean'||input.recurrence!=null||input.skill_level!=null&&!['beginner','intermediate','advanced'].includes(input.skill_level))fail('INVALID_GAME',400);
 if(cairoStart(date,time)<=Date.now())fail('GAME_ALREADY_STARTED');
 const hash=await sha256(JSON.stringify(Object.entries(input).sort(([a],[b])=>a.localeCompare(b))));
 const replay=async()=>{const old=await db.prepare('SELECT * FROM playza_native_game_creation_requests WHERE user_id=? AND request_id=?').bind(uid,requestId).first();if(!old)return null;if(old.input_hash!==hash)fail('REQUEST_ID_REUSED');const g=await db.prepare("SELECT id,invite_code,booking_total,host_pays,host_total,share_price,status,creation_payment_approved,game_date,start_time FROM friendly_games WHERE id=? AND creator_id=?").bind(old.game_id,uid).first();if(!g||g.status==='cancelled')fail('GAME_CANCELLED');
 if(mayPublishImmediately&&!g.creation_payment_approved&&['open','full'].includes(g.status)&&cairoStart(g.game_date,g.start_time)>Date.now()){
  // Handle a request retried after an older deployment created the draft.
  // Re-check session, trusted identity and exact draft before changing only publication.
  await db.batch([sessionGuard(db,session),trustedGuard(db),db.prepare("UPDATE friendly_games SET creation_payment_approved=1 WHERE id=? AND creator_id=? AND creation_payment_approved=0 AND status IN('open','full') AND game_date=? AND start_time=?").bind(g.id,uid,g.game_date,g.start_time),assert(db,"SELECT count(*) FROM friendly_games WHERE id=? AND creator_id=? AND creation_payment_approved=1 AND status IN('open','full') AND game_date=? AND start_time=?",g.id,uid,g.game_date,g.start_time)]);g.creation_payment_approved=1;
 }
 const amount=g.host_pays?g.host_total:g.share_price;return {id:g.id,amount,remaining:Math.max(0,Math.round((g.booking_total-amount)*100)/100),inviteCode:g.invite_code,trustedPublication:!!(mayPublishImmediately&&g.creation_payment_approved),replayed:true};};
 const old=await replay();if(old)return old;
 const {venue,n,rental,perPlayer,fullCourt}=await venueQuote(db,input.playgroundId,hours);
 if(sport.toLowerCase()!==venue.sport_name.toLowerCase()||min<n)fail('SPORT_MINIMUM_PLAYERS');
 const start=minute(time),end=start+Math.round(hours*60);if(end>1440)fail('INVALID_GAME_TIME');
 const profile=await db.prepare('SELECT id,name,username,nickname FROM profiles WHERE id=?').bind(uid).first();if(!profile||!clean(profile.name,200))fail('PROFILE_REQUIRED');
 const candidates=availableCourts(venue,date,start,end);
 let court=null;for(const c of candidates){const q=await db.prepare(occupancySQL+' AS free').bind(...occupancyArgs(venue.id,date,c,start,end)).first();if(q?.free===1){court=c;break;}}if(!court)fail('COURT_UNAVAILABLE');
 const amount=(hostPays?fullCourt:perPlayer)/100,total=(hostPays?fullCourt:perPlayer*n)/100;
 const id=crypto.randomUUID(),pid=crypto.randomUUID(),invite=crypto.randomUUID().replaceAll('-','').slice(0,12).toUpperCase(),created=new Date().toISOString(),name=profile.nickname?.trim()||profile.name.trim();
 const fields=['approval_status','sport_id','rental_cost','court_count','working_hours','unavailable_slots','court_availability','blocked_dates','owner_profile_id','area','name','lat','lng'];
 try{await db.batch([sessionGuard(db,session),...(mayPublishImmediately?[trustedGuard(db)]:[]),
 assert(db,'SELECT count(*) FROM venues WHERE id=? AND '+fields.map(f=>f+' IS ?').join(' AND '),venue.id,...fields.map(f=>venue[f])),
 assert(db,'SELECT count(*) FROM sports WHERE id=? AND name=?',venue.sport_id,venue.sport_name),
 assert(db,'SELECT count(*) FROM profiles WHERE id=? AND name IS ? AND username IS ? AND nickname IS ?',uid,profile.name,profile.username,profile.nickname),
 assert(db,occupancySQL,...occupancyArgs(venue.id,date,court,start,end)),
 assert(db,'SELECT CASE WHEN count(*)=0 THEN 1 ELSE 0 END FROM friendly_games WHERE invite_code=?',invite),
 db.prepare(`INSERT INTO friendly_games(id,creator_id,creator_name,creator_username,creator_nickname,sport,title,description,area,location,lat,lng,playground_id,court_number,game_date,start_time,max_players,min_players,duration_hours,playground_hourly_rate,share_price,skill_level,is_public,status,created_at,recurrence,invite_code,gender,min_age,max_age,host_pays,host_total,booking_total,owner_rental_total,pricing_version,creation_payment_approved)
 VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'open',?,NULL,?,?,?,?,?,?,?,?,2,?)`).bind(id,uid,name,profile.username,profile.nickname,venue.sport_name,title,description||null,venue.area,venue.name,venue.lat,venue.lng,venue.id,court,date,time,max,min,hours,venue.rental_cost,hostPays?0:perPlayer/100,input.skill_level??null,pub?1:0,created,invite,gender,ageMin,ageMax,hostPays?1:0,hostPays?amount:null,total,rental/100,mayPublishImmediately?1:0),
 db.prepare("INSERT INTO friendly_game_participants(id,game_id,member_id,role,joined_at,is_waitlisted,share_amount,pay_status,player_name,kickoff_remind_opt_in) VALUES(?,?,?,'organizer',?,0,?,'unpaid',?,0)").bind(pid,id,uid,created,amount,name),
 db.prepare('INSERT INTO playza_native_game_creation_requests(user_id,request_id,game_id,input_hash,created_at) VALUES(?,?,?,?,?)').bind(uid,requestId,id,hash,created)
 ]);}catch{const old=await replay();if(old)return old;fail('GAME_CREATION_CONFLICT');}
 return {id,amount,remaining:Math.max(0,Math.round((total-amount)*100)/100),inviteCode:invite,trustedPublication:!!mayPublishImmediately,replayed:false};
}
