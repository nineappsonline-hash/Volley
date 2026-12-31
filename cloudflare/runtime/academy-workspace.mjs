import {academyWorkflows} from './academy-workflows.mjs';
import {academyFinance} from './academy-finance.mjs';
import {academyOperations} from './academy-operations.mjs';
import {trainingCatalog} from './training-catalog.mjs';
import {ApiError,uuid} from './security.mjs';
import {academyPermissionQuery,requireAcademyPermission,academyPermissionGuard} from './academy-permissions.mjs';
const fail=(code,status=409)=>{throw new ApiError(status,code)};
const check=(db,sql,...args)=>db.prepare('INSERT OR REPLACE INTO playza_runtime_assert(id,ok) VALUES(1,('+sql+'))').bind(...args);
const dateNow=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Cairo'}).format(new Date());
const validDate=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s+'T00:00:00Z'))&&new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s;
const rows=async(db,sql,...args)=>{const x=(await db.prepare(sql+' LIMIT 501').bind(...args).all()).results;if(x.length>500)fail('WORKSPACE_PAGINATION_REQUIRED');return x};
const rosterRows=async(db,sql,...args)=>{const x=(await db.prepare(sql+' LIMIT 5001').bind(...args).all()).results;if(x.length>5000)fail('WORKSPACE_PAGINATION_REQUIRED');return x};
const json=s=>{try{const x=JSON.parse(s??'{}');return x&&typeof x==='object'&&!Array.isArray(x)?x:{}}catch{return {}}};
const bool=x=>!!x;
const audit=(db,s,aid,action,id,details,now)=>db.prepare('INSERT INTO academy_audit_log(academy_id,actor_id,action,entity_id,details,created_at) VALUES(?,?,?,?,?,?)').bind(aid,s.account.id,action,id,JSON.stringify(details),now);
async function aidFor(db,s){const p=await db.prepare('SELECT academy_id FROM profiles WHERE id=?').bind(s.account.id).first();if(!uuid(p?.academy_id))fail('ACADEMY_PERMISSION_REQUIRED',403);return p.academy_id}
async function caps(db,s,aid){
 const names=['owner','training','bookings','attendance','members','finance','leads','audit'];await requireAcademyPermission(db,s,aid,'read');
 const values=await Promise.all(names.map(async cap=>{const q=academyPermissionQuery(s,aid,cap);const r=await db.prepare(q.sql.replace('SELECT count(*)','SELECT count(*) n')).bind(...q.args).first();return [cap,r?.n===1]}));return Object.fromEntries(values)
}
export async function academyWorkspace(db,s,input){
 const aid=await aidFor(db,s),action=input.action;
 if(['reschedule-booking','import-roster'].includes(action))return academyWorkflows(db,s,input,aid);
 if(['adjust-membership','resolve-renewal'].includes(action))return academyFinance(db,s,input,aid);
 if(['set-staff','member-details','save-lead','renewal-reminder'].includes(action))return academyOperations(db,s,input,aid);
 if(action==='access'){await requireAcademyPermission(db,s,aid,'read');return {allowed:true}}
 if(action==='checkin'){
  const id=input.bookingId,date=input.date,time=input.time,present=input.present;
  if(!uuid(id)||!validDate(date)||typeof time!=='string'||!/^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?$/.test(time)||typeof present!=='boolean')fail('INVALID_CHECKIN',400);
  if(date>dateNow())fail('FUTURE_SESSION');
  await requireAcademyPermission(db,s,aid,'attendance');
  const match="SELECT count(*) FROM academy_training_booking_sessions x JOIN academy_training_bookings b ON b.id=x.booking_id JOIN academy_training_programs p ON p.id=b.program_id WHERE x.booking_id=? AND x.session_date=? AND x.starts_at=? AND p.academy_id=? AND b.status='approved'";
  const n=await db.prepare(match.replace('SELECT count(*)','SELECT count(*) n')).bind(id,date,time,aid).first();if(n?.n!==1)fail('CONFIRMED_SESSION_REQUIRED',403);
  const prior=await db.prepare('SELECT is_present FROM academy_booking_checkins WHERE booking_id=? AND session_date=? AND starts_at=?').bind(id,date,time).first();if(prior?.is_present===Number(present))return {ok:true,replayed:true};
  const now=new Date().toISOString();
  try{await db.batch([academyPermissionGuard(db,s,aid,'attendance'),check(db,match,id,date,time,aid),db.prepare('INSERT INTO academy_booking_checkins(booking_id,session_date,starts_at,is_present,marked_by,marked_at) VALUES(?,?,?,?,?,?) ON CONFLICT(booking_id,session_date,starts_at) DO UPDATE SET is_present=excluded.is_present,marked_by=excluded.marked_by,marked_at=excluded.marked_at').bind(id,date,time,Number(present),s.account.id,now),audit(db,s,aid,'booking_attendance',id,{date,time,present},now)])}catch{fail('CHECKIN_CONFLICT')}
  return {ok:true};
 }
 if(action==='assign-branch'){
  const id=input.id,b=input.branchId??null,table=input.kind==='program'?'academy_training_programs':input.kind==='session'?'training_sessions':null;
  if(!table||!uuid(id)||b!==null&&!uuid(b))fail('INVALID_BRANCH_ASSIGNMENT',400);
  await requireAcademyPermission(db,s,aid,'training');const old=await db.prepare('SELECT branch_id FROM '+table+' WHERE id=? AND academy_id=?').bind(id,aid).first();if(!old)fail('NOT_FOUND',404);
  if(old.branch_id===b)return {ok:true};
  const steps=[academyPermissionGuard(db,s,aid,'training'),check(db,'SELECT count(*) FROM '+table+' WHERE id=? AND academy_id=? AND branch_id IS ?',id,aid,old.branch_id)];
  if(b)steps.push(check(db,'SELECT count(*) FROM academy_branches WHERE id=? AND academy_id=?',b,aid));
  // Do not silently reclassify the location of already recorded financial history.
  if(table==='academy_training_programs')steps.push(check(db,"SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM academy_training_bookings WHERE program_id=? AND status IN('awaiting_payment','submitted','approved')) THEN 1 ELSE 0 END",id));
  else steps.push(check(db,'SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM attendance WHERE session_id=?) THEN 1 ELSE 0 END',id));
  steps.push(db.prepare('UPDATE '+table+' SET branch_id=? WHERE id=? AND academy_id=?').bind(b,id,aid),audit(db,s,aid,'branch_assignment',id,{kind:input.kind,branch_id:b},new Date().toISOString()));
  try{await db.batch(steps)}catch{fail('BRANCH_ASSIGNMENT_CONFLICT_OR_BOOKED')}
  return {ok:true};
 }
 const c=await caps(db,s,aid);
 if(action==='cash-ledger'){
  if(!c.finance)fail('ACADEMY_PERMISSION_REQUIRED',403);
  return {rows:await rows(db,"SELECT kind,amount,created_at,branch_id FROM academy_member_ledger WHERE academy_id=? AND kind IN('payment','refund') ORDER BY created_at,id",aid)};
 }
 if(action!=='workspace')fail('INVALID_ACTION',400);
 const b=input.branchId??null,day=input.day??dateNow();if(b!==null&&!uuid(b)||!validDate(day))fail('INVALID_WORKSPACE_FILTER',400);
 if(b&&!await db.prepare('SELECT id FROM academy_branches WHERE id=? AND academy_id=?').bind(b,aid).first())fail('INVALID_BRANCH',403);
 const a=await db.prepare('SELECT id,name,slug,is_public,logo_url FROM academies WHERE id=?').bind(aid).first();if(!a)fail('NOT_FOUND',404);
 const [branches,members,programs,bookings,agenda,sessions,payments,renewal_requests,ledger,staff,leads,renewals,audits,setupRow,credit]=await Promise.all([
  rows(db,'SELECT id,name FROM academy_branches WHERE academy_id=? ORDER BY is_main DESC,created_at,id',aid),
  rosterRows(db,`SELECT p.id,p.name,p.email IS NOT NULL has_account,p.email,p.phone,p.branch_id,p.guardian_id,p.training_frozen_until frozen_until,p.subscription_sessions sessions,d.contact_email,d.emergency_name,d.emergency_phone,d.consent_status,d.consent_note FROM profiles p LEFT JOIN academy_member_details d ON d.member_id=p.id AND d.academy_id=p.academy_id WHERE p.academy_id=? AND p.role='member' AND (? IS NULL OR p.branch_id=?) ORDER BY p.name,p.id`,aid,b,b),
  rows(db,'SELECT id,name,branch_id,active,venue_id FROM academy_training_programs WHERE academy_id=? AND (? IS NULL OR branch_id=?) ORDER BY name,id',aid,b,b),
  c.bookings||c.finance?rows(db,`SELECT b.*,CASE WHEN EXISTS(SELECT 1 FROM playza_runtime_receipt_claims c JOIN playza_runtime_uploads u ON u.object_key=c.object_key AND u.owner_id=c.user_id JOIN playza_runtime_receipt_hashes h ON h.object_key=u.object_key AND h.owner_id=u.owner_id WHERE c.object_key=b.receipt_path AND c.participant_id=b.id AND c.user_id=b.member_id) THEN 1 ELSE 0 END verified FROM academy_training_bookings b JOIN academy_training_programs p ON p.id=b.program_id WHERE p.academy_id=? AND (? IS NULL OR p.branch_id=?) ORDER BY b.created_at DESC,b.id`,aid,b,b):[],
  c.attendance||c.bookings?rows(db,`SELECT b.id booking_id,m.id member_id,m.name member,p.name program,p.id program_id,v.name venue,x.session_date date,x.starts_at time,x.ends_at end,c.is_present present,m.training_frozen_until frozen_until,p.branch_id,x.court_number court FROM academy_training_booking_sessions x JOIN academy_training_bookings b ON b.id=x.booking_id AND b.status='approved' JOIN academy_training_programs p ON p.id=b.program_id JOIN profiles m ON m.id=b.member_id JOIN venues v ON v.id=p.venue_id LEFT JOIN academy_booking_checkins c ON c.booking_id=x.booking_id AND c.session_date=x.session_date AND c.starts_at=x.starts_at WHERE p.academy_id=? AND x.session_date BETWEEN ? AND date(?,'+30 days') AND (? IS NULL OR p.branch_id=?) ORDER BY x.session_date,x.starts_at,m.name`,aid,day,day,b,b):[],
  c.training?rows(db,"SELECT id,date,time,branch_id FROM training_sessions WHERE academy_id=? AND date BETWEEN ? AND date(?,'+30 days') AND (? IS NULL OR branch_id=?) ORDER BY date,time,id",aid,day,day,b,b):[],
  c.finance?rows(db,'SELECT id,member_id,amount,payment_date,branch_id FROM payments WHERE academy_id=? AND (? IS NULL OR branch_id=?) ORDER BY payment_date DESC,id',aid,b,b):[],
  c.finance?rows(db,"SELECT r.id,r.member_id,r.plan_name,r.sessions,r.amount FROM renewal_requests r JOIN profiles p ON p.id=r.member_id AND p.academy_id=r.academy_id WHERE r.academy_id=? AND r.status='pending' AND (? IS NULL OR p.branch_id=?) ORDER BY r.created_at,r.id",aid,b,b):[],
  c.finance?rows(db,'SELECT id,member_id,booking_id,payment_id,branch_id,kind,amount,reason,sessions,created_at FROM academy_member_ledger WHERE academy_id=? AND (? IS NULL OR branch_id=?) ORDER BY created_at DESC,id',aid,b,b):[],
  c.owner?rows(db,'SELECT s.profile_id,p.name,s.role,s.active FROM academy_staff s JOIN profiles p ON p.id=s.profile_id AND p.academy_id=s.academy_id WHERE s.academy_id=? ORDER BY p.name,s.profile_id',aid):[],
  c.leads?rows(db,'SELECT id,name,email,phone,stage,member_id,branch_id,trial_date,followup_date,notes FROM academy_leads WHERE academy_id=? AND (? IS NULL OR branch_id=?) ORDER BY updated_at DESC,id',aid,b,b):[],
  c.leads?rosterRows(db,`SELECT p.id member_id,p.name,p.email IS NOT NULL has_account,max(coalesce(p.subscription_sessions,0)-(SELECT count(*) FROM attendance t JOIN training_sessions s ON s.id=t.session_id AND s.academy_id=p.academy_id WHERE t.member_id=p.id AND t.is_present=1 AND s.status<>'canceled' AND s.date>=coalesce((SELECT max(payment_date) FROM payments WHERE member_id=p.id AND academy_id=p.academy_id),p.join_date)),0) remaining,(SELECT max(created_at) FROM academy_outreach WHERE academy_id=p.academy_id AND member_id=p.id) last_reminder,EXISTS(SELECT 1 FROM renewal_requests r WHERE r.member_id=p.id AND r.academy_id=p.academy_id AND r.status='pending') pending_request FROM profiles p WHERE p.academy_id=? AND p.role='member' AND p.is_active=1 AND (? IS NULL OR p.branch_id=?) ORDER BY p.name,p.id`,aid,b,b):[],
  c.audit?(await db.prepare('SELECT id,actor_id,action,entity_id,details,created_at FROM academy_audit_log WHERE academy_id=? ORDER BY created_at DESC,id DESC LIMIT 200').bind(aid).all()).results:[],
  db.prepare(`SELECT EXISTS(SELECT 1 FROM sports WHERE academy_id=?) sports,EXISTS(SELECT 1 FROM venues WHERE academy_id=? AND approval_status='approved') venue,EXISTS(SELECT 1 FROM coaches WHERE academy_id=?) coach,EXISTS(SELECT 1 FROM academy_training_programs WHERE academy_id=?) prices,EXISTS(SELECT 1 FROM academy_training_programs WHERE academy_id=? AND active=1) training,EXISTS(SELECT 1 FROM training_sessions WHERE academy_id=? AND date>=? AND status='scheduled') schedule`).bind(aid,aid,aid,aid,aid,aid,dateNow()).first(),
  c.finance?db.prepare("SELECT coalesce(sum(amount),0) credit FROM academy_member_ledger WHERE academy_id=? AND kind IN('credit','credit_used')").bind(aid).first():{credit:0}
 ]);
 if(!setupRow.schedule&&setupRow.training){const catalog=await trainingCatalog(db,{academyId:aid},Date.now(),true);setupRow.schedule=catalog.rows.some(p=>p.active&&p.slots.some(s=>s.seats_left>0))?1:0;}
 return {academy:{id:a.id,name:a.name,slug:a.slug,is_public:bool(a.is_public)},capabilities:c,setup:{identity:!!a.logo_url&&!!a.name,branches:branches.length>0,public:!!a.is_public&&!!a.slug,...Object.fromEntries(Object.entries(setupRow??{}).map(([k,v])=>[k,!!v]))},branches,
  members:members.map(({email,phone,contact_email,emergency_name,emergency_phone,consent_status,consent_note,has_account,...m})=>({...m,has_account:bool(has_account),email:c.members?(email??contact_email):null,phone:c.members?phone:null,details:c.members?{contact_email,emergency_name,emergency_phone,consent_status,consent_note}:c.attendance?{emergency_name,emergency_phone,consent_status}:{}})),
  programs:programs.map(p=>({...p,active:bool(p.active)})),bookings:bookings.map(({verified,receipt_path,details,...x})=>({...x,details:json(details),receipt_path:c.finance&&verified?receipt_path:null,receipt_available:!!receipt_path})),agenda:agenda.map(x=>({...x,present:x.present===null?null:bool(x.present)})),sessions,payments,renewal_requests,ledger,staff:staff.map(x=>({...x,active:bool(x.active)})),leads,renewals:renewals.map(x=>({...x,has_account:bool(x.has_account),pending_request:bool(x.pending_request)})),audit:audits.map(x=>({...x,details:json(x.details)})),credit_balance:credit.credit};
}
