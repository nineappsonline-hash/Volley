import {publicTrainingMedia} from './training-media.mjs';
import {ApiError,uuid} from './security.mjs';
import {cairoStart} from './games.mjs';
const rows=async(db,sql,...args)=>(await db.prepare(sql).bind(...args).all()).results;
const dayString=date=>new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Cairo',year:'numeric',month:'2-digit',day:'2-digit'}).format(date);
const addDays=(d,n)=>new Date(Date.parse(d+'T00:00:00Z')+n*86400000).toISOString().slice(0,10);
function arr(raw){try{const a=typeof raw==='string'?JSON.parse(raw):raw??[];return Array.isArray(a)?a:null;}catch{return null}}
function time(value){if(typeof value!=='string'||!/^([01]\d|2[0-3]):[0-5]\d(?::00(?:\.0+)?)?$/.test(value))return null;return Number(value.slice(0,2))*60+Number(value.slice(3,5));}
const endTime=value=>value==='24:00'||value==='24:00:00'?1440:time(value);
const overlaps=(a,b,c,d)=>a<d&&c<b;
export function candidates(v,date,start,end){
 const count=v.court_count,weekday=new Date(date+'T00:00:00Z').getUTCDay(),hours=arr(v.working_hours),blocked=arr(v.unavailable_slots),courtHours=arr(v.court_availability),dates=arr(v.blocked_dates);
 if(!Number.isInteger(count)||count<1||count>100||[hours,blocked,courtHours,dates].some(x=>!x))return [];
 const sameDay=w=>Number(w?.weekday)===weekday;
 const fits=w=>sameDay(w)&&time(w.start)!==null&&endTime(w.end)!==null&&start>=time(w.start)&&end<=endTime(w.end);
 const blockedBy=w=>w.all_day===true||w.all_day==='true'||time(w.start)===null||endTime(w.end)===null||overlaps(start,end,time(w.start),endTime(w.end));
 if(hours.length&&!hours.some(fits)||blocked.some(w=>sameDay(w)&&blockedBy(w))||dates.some(w=>w?.date===date&&blockedBy(w)))return [];
 return Array.from({length:count},(_,i)=>i+1).filter(c=>!courtHours.length||courtHours.some(w=>Number(w?.court_number)===c&&fits(w)));
}
async function bookings(db,venueId,first,last,now){
 const data=await rows(db,`SELECT 'game' kind,id ref,NULL program_id,game_date day,start_time starts_at,NULL ends_at,coalesce(duration_hours,1)*60 minutes,coalesce(court_number,1) court FROM friendly_games WHERE playground_id=? AND game_date BETWEEN ? AND ? AND coalesce(status,'')<>'cancelled'
 UNION ALL SELECT 'rental',id,NULL,rental_date,start_time,NULL,hours*60,coalesce(court_number,1) FROM venue_rentals WHERE venue_id=? AND rental_date BETWEEN ? AND ?
 UNION ALL SELECT 'session',id,NULL,date,time,NULL,duration_minutes,coalesce(court_number,1) FROM training_sessions WHERE venue_id=? AND date BETWEEN ? AND ? AND coalesce(status,'')<>'canceled'
 UNION ALL SELECT 'program',b.id,bs.program_id,bs.session_date,bs.starts_at,bs.ends_at,NULL,coalesce(bs.court_number,1) FROM academy_training_booking_sessions bs JOIN academy_training_programs p ON p.id=bs.program_id JOIN academy_training_bookings b ON b.id=bs.booking_id WHERE p.venue_id=? AND bs.session_date BETWEEN ? AND ? AND (b.status IN('submitted','approved') OR (b.status='awaiting_payment' AND julianday(b.hold_until)>julianday(?)))`,...Array.from({length:4},()=>[venueId,first,last]).flat(),new Date(now).toISOString());
 const grouped=new Map();for(const b of data){const d=grouped.get(b.day)??[];d.push(b);grouped.set(b.day,d);}return grouped;
}
export function slotCourts(program,venue,existing,date,start,end){
 const active=existing.filter(b=>b.kind==='program'&&b.program_id===program.id&&time(b.starts_at)===start&&endTime(b.ends_at)===end),sameRefs=new Set(active.map(b=>b.ref));
 const good=candidates(venue,date,start,end),shared=new Set(active.map(b=>b.court));
 // An existing group must share exactly one court. Conflicting old rows
 // get zero availability until reconciled; don't silently double-book.
 if(shared.size>1)return {court:null,seats:0};
 const free=good.filter(c=>(!shared.size||shared.has(c))&&!existing.some(b=>{
  if(b.kind==='program'&&b.program_id===program.id&&sameRefs.has(b.ref)&&time(b.starts_at)===start&&endTime(b.ends_at)===end)return false;
  if(Number(b.court)!==c)return false;
  const s=time(b.starts_at),e=b.kind==='program'?endTime(b.ends_at):s===null||!Number.isFinite(b.minutes)?null:s+b.minutes;
  return s===null||e===null||e<=s||overlaps(start,end,s,e);
 }));
 const capacity=Number(program.capacity);
 return {court:free[0]??null,seats:free.length&&Number.isInteger(capacity)&&capacity>0?Math.max(0,capacity-active.length):0};
}
export async function trainingCatalog(db,input,now=Date.now(),admin=false,internal=false){
 const id=input.id??null,academyId=input.academyId??null;
 if((id!==null&&!uuid(id))||(academyId!==null&&!uuid(academyId)))throw new ApiError(400,'INVALID_TRAINING_PROGRAM');
 const data=await rows(db,`SELECT p.*,a.name academy_name,a.slug academy_slug,s.name sport,v.name venue_name,v.address venue_address,v.lat venue_lat,v.lng venue_lng,v.area venue_area,v.governorate venue_governorate,v.court_count,v.working_hours,v.unavailable_slots,v.blocked_dates,v.court_availability,(SELECT round(avg(r.rating),1) FROM training_ratings r WHERE r.program_id=p.id) rating,(SELECT count(*) FROM training_ratings r WHERE r.program_id=p.id) rating_count
 FROM academy_training_programs p JOIN academies a ON a.id=p.academy_id JOIN sports s ON s.id=p.sport_id JOIN venues v ON v.id=p.venue_id WHERE (? IS NULL OR p.id=?) AND (? IS NULL OR p.academy_id=?) AND ((p.active=1 AND a.is_public=1 AND v.approval_status='approved') OR ?=1) ORDER BY p.name,p.id LIMIT 100`,id,id,academyId,academyId,admin?1:0);
 const first=dayString(new Date(now)),last=addDays(first,29),cache=new Map();
 for(const v of new Set(data.map(p=>p.venue_id)))cache.set(v,await bookings(db,v,first,last,now));
 return {rows:data.map(p=>{
  const schedule=arr(p.schedule)??[],slots=[];
  if(schedule.length<=14)for(let day=0;day<30;day++){
   const date=addDays(first,day),weekday=new Date(date+'T00:00:00Z').getUTCDay();
   for(const s of schedule.filter(s=>Number(s?.weekday)===weekday)){
    const start=time(s.start),end=endTime(s.end);if(start===null||end===null||start>=end)continue;
    const starts_at=s.start.slice(0,5)+':00',ends_at=s.end.slice(0,5)+':00';
    let at;try{at=cairoStart(date,starts_at)}catch{continue}if(at<=now)continue;
    const available=slotCourts(p,p,cache.get(p.venue_id).get(date)??[],date,start,end);
    slots.push({session_date:date,starts_at,ends_at,seats_left:available.seats,...(internal?{court:available.court}:{})});
   }
  }
  slots.sort((a,b)=>(a.session_date+a.starts_at).localeCompare(b.session_date+b.starts_at));
  // Public schedule and offer info only, never expose internal occupancy IDs
  // or location rules. Migrated active program media is currently empty;
  // verified storage mapping is required before enabling any image references.
  const {court_count,working_hours,unavailable_slots,blocked_dates,court_availability,media,...info}=p;
  return {...info,active:!!p.active,schedule,media:publicTrainingMedia(media),slots,...(internal?{venueGuard:{court_count,working_hours,unavailable_slots,blocked_dates,court_availability},rawSchedule:p.schedule}:{})};
 })};
}
