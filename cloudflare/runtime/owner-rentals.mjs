import {ApiError,uuid,isPlatformAdmin,sha256} from './security.mjs';
import {cairoStart,piastres} from './games.mjs';
import {candidates} from './training-catalog.mjs';
const fail=(code,status=409)=>{throw new ApiError(status,code)};
const assert=(db,sql,...args)=>db.prepare('INSERT OR REPLACE INTO playza_runtime_assert(id,ok) VALUES(1,('+sql+'))').bind(...args);
const clean=(v,max)=>typeof v==='string'&&v.trim().length<=max?v.trim():'';
const CairoToday=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Cairo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const guard=(db,s,admin=false)=>assert(db,`SELECT count(*) FROM playza_runtime_sessions s JOIN _playza_auth_users u ON u.id=s.user_id WHERE s.user_id=? AND s.token_hash=? AND s.revoked_at IS NULL AND json_extract(u.record_json,'$.deleted_at') IS NULL AND (json_extract(u.record_json,'$.banned_until') IS NULL OR julianday(json_extract(u.record_json,'$.banned_until'))<=julianday('now')) AND coalesce(json_extract(u.record_json,'$.is_anonymous'),0)=0${admin?" AND lower(json_extract(u.record_json,'$.email'))=? AND json_extract(u.record_json,'$.email_confirmed_at') IS NOT NULL":''}`,s.account.id,s.hash,...(admin?[s.account.email.toLowerCase()]:[]));
const mins=col=>"(CAST(substr("+col+",1,2) AS INTEGER)*60+CAST(substr("+col+",4,2) AS INTEGER))";
const overlap=(t,d)=>`(${t} IS NULL OR ${d} IS NULL OR (${mins(t)}<? AND ?<${mins(t)}+${d}))`;
const occupancy=`SELECT CASE WHEN 
 NOT EXISTS(SELECT 1 FROM friendly_games f WHERE f.playground_id=? AND f.game_date=? AND coalesce(f.court_number,1)=? AND coalesce(f.status,'')<>'cancelled' AND ${overlap('f.start_time','coalesce(f.duration_hours,1)*60')})
 AND NOT EXISTS(SELECT 1 FROM venue_rentals r WHERE r.venue_id=? AND r.rental_date=? AND coalesce(r.court_number,1)=? AND (r.id IS NOT ?) AND ${overlap('r.start_time','r.hours*60')})
 AND NOT EXISTS(SELECT 1 FROM training_sessions s WHERE s.venue_id=? AND s.date=? AND coalesce(s.court_number,1)=? AND coalesce(s.status,'')<>'canceled' AND ${overlap('s.time','s.duration_minutes')})
 AND NOT EXISTS(SELECT 1 FROM academy_training_booking_sessions bs JOIN academy_training_programs tp ON tp.id=bs.program_id JOIN academy_training_bookings b ON b.id=bs.booking_id WHERE tp.venue_id=? AND bs.session_date=? AND coalesce(bs.court_number,1)=? AND (b.status IN('submitted','approved') OR (b.status='awaiting_payment' AND julianday(b.hold_until)>julianday('now'))) AND (bs.starts_at IS NULL OR bs.ends_at IS NULL OR (${mins('bs.starts_at')}<? AND ?<${mins('bs.ends_at')})))
 THEN 1 ELSE 0 END`;
const occArgs=(venue,date,court,start,end,exclude)=>[venue,date,court,end,start,venue,date,court,exclude,end,start,venue,date,court,end,start,venue,date,court,end,start];
const venueAccess=`(v.owner_profile_id=? OR (v.academy_id IS NOT NULL AND EXISTS(SELECT 1 FROM profiles p WHERE p.id=? AND p.is_active=1 AND p.role='admin' AND p.academy_id=v.academy_id)))`;
const noVenueAccess=`EXISTS(SELECT 1 FROM profiles p WHERE p.id=? AND p.is_active=1 AND p.role='admin' AND p.academy_id=r.academy_id)`;
const rentalScope=`(EXISTS(SELECT 1 FROM venues v WHERE v.id=r.venue_id AND ${venueAccess}) OR (r.venue_id IS NULL AND ${noVenueAccess}))`;
async function accessibleRental(db,s,id){
 if(!uuid(id))fail('NOT_FOUND',404);const admin=isPlatformAdmin(s.account),uid=s.account.id;
 const b=await db.prepare('SELECT r.* FROM venue_rentals r WHERE r.id=?'+(admin?'':' AND '+rentalScope)).bind(id,...(admin?[]:[uid,uid,uid])).first();if(!b)fail('NOT_FOUND',404);return b
}
export async function ownerRentals(db,s,input){
 const uid=s.account.id,admin=isPlatformAdmin(s.account),action=input.action;
 if(action==='rentals'){
  const sql='SELECT r.*,v.name venue_name,v.rental_cost FROM venue_rentals r LEFT JOIN venues v ON v.id=r.venue_id '+(admin?'':'WHERE '+rentalScope)+' ORDER BY r.rental_date DESC,r.start_time DESC,r.id DESC LIMIT 500';
  const {results}=await db.prepare(sql).bind(...(admin?[]:[uid,uid,uid])).all();
  return {rows:results.map(({venue_name,rental_cost,...r})=>({...r,is_paid:!!r.is_paid,venues:venue_name?{name:venue_name,rental_cost}:null}))};
 }
 if(action==='delete-rental'){
  const b=await accessibleRental(db,s,input.id);if(b.is_paid)fail('PAID_RENTAL_RECONCILIATION_REQUIRED');
  try{await db.batch([guard(db,s,admin),assert(db,"SELECT count(*) FROM venue_rentals r WHERE r.id=? AND coalesce(r.is_paid,0)=0"+(admin?'':' AND '+rentalScope),b.id,...(admin?[]:[uid,uid,uid])),db.prepare('DELETE FROM venue_rentals WHERE id=?').bind(b.id)])}catch{fail('RENTAL_CONFLICT')}return {ok:true};
 }
 if(action!=='save-rental')fail('INVALID_ACTION',400);
 const old=input.id?await accessibleRental(db,s,input.id):null,requestId=input.requestId,venueId=input.venue_id??null,name=clean(input.customer_name,120),phone=clean(input.customer_phone??'',40),email=clean(input.customer_email??'',200),notes=clean(input.notes??'',1000),date=input.rental_date,time=input.start_time,hours=input.hours??1,paid=input.is_paid??false,method=input.payment_method??null;
 if(!name||!uuid(requestId)||venueId!==null&&!uuid(venueId)||!/^\d{4}-\d{2}-\d{2}$/.test(date??'')||!/^([01]\d|2[0-3]):[0-5]\d(?::00)?$/.test(time??'')||!Number.isFinite(hours)||hours<=0||hours>24||Math.abs(hours*60-Math.round(hours*60))>1e-6||typeof paid!=='boolean'||(method!==null&&!['cash','bank_transfer','e_wallet'].includes(method))||paid&&!method||email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))fail('INVALID_RENTAL',400);
 cairoStart(date,time);const price=piastres(input.price);if(price>1000000000)fail('INVALID_RENTAL_PRICE',400);
 const profile=await db.prepare('SELECT role,academy_id,is_active FROM profiles WHERE id=?').bind(uid).first();
 const venue=venueId?await db.prepare('SELECT v.* FROM venues v WHERE id=?'+(admin?'':' AND '+venueAccess)).bind(venueId,...(admin?[]:[uid,uid])).first():null;
 if(venueId&&(!venue||venue.approval_status!=='approved'))fail('VENUE_UNAVAILABLE',404);
 if(!venueId&&!admin&&!(profile?.role==='admin'&&profile.is_active&&profile.academy_id))fail('RENTAL_PERMISSION_REQUIRED',403);
 const academy=venue?.academy_id??profile?.academy_id??null,start=Number(time.slice(0,2))*60+Number(time.slice(3,5)),end=start+Math.round(hours*60);
 if(end>1440)fail('INVALID_RENTAL_TIME');
 if(old?.is_paid&&(old.venue_id!==venueId||old.rental_date!==date||old.start_time.slice(0,5)!==time.slice(0,5)||old.hours!==hours||piastres(old.price)!==price||paid!==true||method!==old.payment_method))fail('PAID_RENTAL_RECONCILIATION_REQUIRED');
 const hash=await sha256(JSON.stringify({old:old?.id??null,venueId,name,phone,email,notes,date,time:time.slice(0,5),hours,paid,method,price}));
 const replay=async()=>{const r=await db.prepare('SELECT rental_id,input_hash FROM playza_native_rental_requests WHERE user_id=? AND request_id=?').bind(uid,requestId).first();if(r&&r.input_hash!==hash)fail('REQUEST_ID_REUSED');return r};
 const prior=await replay();if(prior)return {id:prior.rental_id,replayed:true};
 let court=old?.court_number??1;
 if(venue){
  const c=candidates(venue,date,start,end);court=null;
  for(const n of (old?.is_paid?c.filter(x=>x===old.court_number):c)){if((await db.prepare(occupancy+' AS free').bind(...occArgs(venueId,date,n,start,end,old?.id??null)).first())?.free===1){court=n;break}}
  if(!court)fail('COURT_UNAVAILABLE');
 }
 const id=old?.id??crypto.randomUUID(),cmd=[guard(db,s,admin)];
 if(venue){const fields=['academy_id','owner_profile_id','approval_status','court_count','working_hours','unavailable_slots','blocked_dates','court_availability'];cmd.push(assert(db,'SELECT count(*) FROM venues v WHERE v.id=? AND '+fields.map(f=>'v.'+f+' IS ?').join(' AND ')+(admin?'':' AND '+venueAccess),venueId,...fields.map(f=>venue[f]),...(admin?[]:[uid,uid])),assert(db,occupancy,...occArgs(venueId,date,court,start,end,old?.id??null)));}
 else if(!admin)cmd.push(assert(db,"SELECT count(*) FROM profiles WHERE id=? AND academy_id=? AND is_active=1 AND role='admin'",uid,academy));
 if(old){
  const fields=['venue_id','academy_id','price','hours','rental_date','start_time','court_number','is_paid','payment_method','customer_name','customer_phone','customer_email','notes'];
  cmd.push(assert(db,'SELECT count(*) FROM venue_rentals r WHERE id=? AND '+fields.map(f=>'r.'+f+' IS ?').join(' AND ')+(admin?'':' AND '+rentalScope),id,...fields.map(f=>old[f]),...(admin?[]:[uid,uid,uid])),
  db.prepare('UPDATE venue_rentals SET academy_id=?,venue_id=?,customer_name=?,customer_phone=?,customer_email=?,price=?,hours=?,rental_date=?,start_time=?,court_number=?,is_paid=?,payment_method=?,notes=? WHERE id=?').bind(academy,venueId,name,phone||null,email||null,price/100,hours,date,old.is_paid?old.start_time:time,court,Number(paid),method,notes||null,id));
 }else cmd.push(db.prepare('INSERT INTO venue_rentals(id,academy_id,venue_id,customer_name,customer_phone,customer_email,price,hours,rental_date,start_time,court_number,is_paid,payment_method,notes,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').bind(id,academy,venueId,name,phone||null,email||null,price/100,hours,date,time,court,Number(paid),method,notes||null,new Date().toISOString()));
 cmd.push(db.prepare('INSERT INTO playza_native_rental_requests(user_id,request_id,rental_id,input_hash) VALUES(?,?,?,?)').bind(uid,requestId,id,hash));
 try{await db.batch(cmd)}catch{const r=await replay();if(r)return {id:r.rental_id,replayed:true};fail('RENTAL_CONFLICT')}
 return {id,replayed:false};
}
export const ownerPayoutPayableSQL=`g.status<>'cancelled' AND g.booking_total>0 AND g.owner_rental_total=p.rental_amount AND p.rental_amount>0 AND g.playground_id=p.venue_id AND g.game_date=p.due_date AND EXISTS(SELECT 1 FROM playza_native_game_creation_requests req WHERE req.game_id=g.id)
 AND coalesce((SELECT sum(min(max(coalesce(x.share_amount,0),0),CASE WHEN g.host_pays=1 THEN g.host_total ELSE g.share_price END)) FROM friendly_game_participants x WHERE x.game_id=g.id AND x.pay_status='approved' AND x.is_waitlisted=0 AND (g.host_pays=0 OR x.role='organizer')),0)+coalesce((SELECT sum(r.amount) FROM friendly_game_rent_payments r WHERE r.game_id=g.id AND r.pay_status='approved'),0)>=g.booking_total
 AND NOT EXISTS(SELECT 1 FROM playza_wallet_cancellation_requests c WHERE c.game_id=g.id AND c.status IN ('pending','approved') AND NOT EXISTS(SELECT 1 FROM playza_wallet_refunds r WHERE r.participant_id=c.participant_id))
 AND NOT EXISTS(SELECT 1 FROM playza_wallet_external_claims c WHERE c.game_id=g.id AND NOT EXISTS(SELECT 1 FROM playza_wallet_refunds r WHERE r.participant_id=c.participant_id))
 AND NOT EXISTS(SELECT 1 FROM kashier_orders c WHERE c.mode='live' AND c.status IN('pending','processing','review_required') AND (c.target_id=g.id OR json_extract(CASE WHEN json_valid(c.details) THEN c.details ELSE '{}' END,'$.game_id')=g.id))`;
export async function ownerPayouts(db,s,input){
 const owner=s.account.id,admin=isPlatformAdmin(s.account);
 if(input.action==='payouts'){
  const {results}=await db.prepare(`SELECT p.*,v.name venue_name,g.title game_title,g.sport,g.start_time,g.court_number,g.duration_hours hours,o.name owner_name,CASE WHEN ? THEN o.phone ELSE NULL END owner_phone,CASE WHEN ${ownerPayoutPayableSQL} THEN 1 ELSE 0 END payable FROM court_owner_payouts p JOIN venues v ON v.id=p.venue_id JOIN friendly_games g ON g.id=p.game_id JOIN profiles o ON o.id=p.owner_id WHERE (?=1 OR p.owner_id=?) ORDER BY p.paid_at IS NOT NULL,p.due_date,p.id LIMIT 500`).bind(Number(admin),Number(admin),owner).all();
  return {rows:results.map(p=>({...p,payable:p.payable===1}))};
 }
 if(input.action!=='record-payout'||!admin)fail('ADMIN_REQUIRED',403);
 const id=input.id,ref=clean(input.paymentReference,200);if(!uuid(id)||!ref||input.confirmed!==true||!Number.isSafeInteger(input.expectedAmountPiastres))fail('PAYOUT_REFERENCE_REQUIRED',400);
 const p=await db.prepare('SELECT * FROM court_owner_payouts WHERE id=?').bind(id).first();if(!p)fail('NOT_FOUND',404);
 if(piastres(p.rental_amount)!==input.expectedAmountPiastres)fail('PAYOUT_AMOUNT_CHANGED');
 if(p.paid_at){if(p.paid_by===owner&&p.payment_reference===ref)return {ok:true};fail('PAYOUT_ALREADY_RECORDED')}
 if(p.due_date>CairoToday())fail('PAYOUT_NOT_DUE');
 try{await db.batch([guard(db,s,true),assert(db,`SELECT count(*) FROM court_owner_payouts p JOIN friendly_games g ON g.id=p.game_id WHERE p.id=? AND p.paid_at IS NULL AND p.due_date<=? AND p.rental_amount=? AND ${ownerPayoutPayableSQL}`,id,CairoToday(),p.rental_amount),
 db.prepare('UPDATE court_owner_payouts SET paid_at=?,paid_by=?,payment_reference=? WHERE id=?').bind(new Date().toISOString(),owner,ref,id)])}catch{fail('PAYOUT_RECONCILIATION_REQUIRED')}
 return {ok:true};
}
