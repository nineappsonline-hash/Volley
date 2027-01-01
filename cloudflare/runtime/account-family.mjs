import {ApiError,uuid,isPlatformAdmin,sha256} from './security.mjs';
const fail=(code,status=400)=>{throw new ApiError(status,code)};
const assert=(db,sql,...args)=>db.prepare('INSERT OR REPLACE INTO playza_runtime_assert(id,ok) VALUES(1,('+sql+'))').bind(...args);
const now=()=>new Date().toISOString();
const day=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Cairo'}).format(new Date());
const parentSql="SELECT p.id,p.academy_id,p.is_active,p.role,p.guardian_id,p.is_parent,p.email FROM profiles p JOIN _playza_auth_users u ON u.id=p.id WHERE p.id=? AND p.role='member' AND p.guardian_id IS NULL AND p.email IS NOT NULL AND lower(p.email)=lower(json_extract(u.record_json,'$.email')) AND p.birth_date IS NOT NULL AND date(p.birth_date)<=date(?,'-18 years') AND json_extract(u.record_json,'$.email_confirmed_at') IS NOT NULL AND json_extract(u.record_json,'$.deleted_at') IS NULL AND coalesce(json_extract(u.record_json,'$.is_anonymous'),0)=0 AND (json_extract(u.record_json,'$.banned_until') IS NULL OR julianday(json_extract(u.record_json,'$.banned_until'))<=julianday('now'))";
const sessionSql="SELECT count(*) FROM playza_runtime_sessions s JOIN _playza_auth_users u ON u.id=s.user_id WHERE s.user_id=? AND s.token_hash=? AND s.revoked_at IS NULL AND json_extract(u.record_json,'$.email_confirmed_at') IS NOT NULL AND json_extract(u.record_json,'$.deleted_at') IS NULL AND coalesce(json_extract(u.record_json,'$.is_anonymous'),0)=0 AND (json_extract(u.record_json,'$.banned_until') IS NULL OR julianday(json_extract(u.record_json,'$.banned_until'))<=julianday('now'))";
const childScope="p.guardian_id=? AND p.role='member' AND p.email IS NULL AND NOT EXISTS(SELECT 1 FROM _playza_auth_users u WHERE u.id=p.id) AND NOT EXISTS(SELECT 1 FROM academy_member_details d WHERE d.member_id=p.id AND d.academy_id=p.academy_id AND d.consent_status='withdrawn')";
const fields='p.id,p.name,p.nickname,p.gender,p.birth_date,p.phone,p.academy_id,p.guardian_id,p.join_date,p.membership_type,p.subscription_sessions,p.sessions_attended,p.member_plan,p.is_active,p.avatar_id,p.created_at';
const shape=r=>({...r,is_active:!!r.is_active,subscription_sessions:Number(r.subscription_sessions??0),sessions_attended:Number(r.sessions_attended??0),membership_type:r.membership_type??'full',member_plan:r.member_plan??'free',avatar_url:null});
const text=(v,max,required=false)=>{if(v==null||v===''){if(required)fail('FAMILY_NAME_REQUIRED');return null}if(typeof v!=='string'||v.trim().length>max||required&&!v.trim())fail('INVALID_FAMILY_DETAILS');return v.trim()||null};
function details(input,requiredDate=false){
 if(!input||typeof input!=='object'||Array.isArray(input))fail('INVALID_FAMILY_DETAILS');
 const birth=input.birth_date||null;
 if((requiredDate&&!birth)||birth!==null&&(typeof birth!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(birth)||birth<'1900-01-01'||birth>day()||!Number.isFinite(Date.parse(birth+'T00:00:00Z'))||new Date(birth+'T00:00:00Z').toISOString().slice(0,10)!==birth))fail('INVALID_BIRTH_DATE');
 if(!['male','female'].includes(input.gender))fail('INVALID_GENDER');
 return {name:text(input.name,100,true),nickname:text(input.nickname,100),gender:input.gender,birth_date:birth,phone:text(input.phone,40)};
}
const parentGuard=(db,id)=>assert(db,'SELECT count(*) FROM ('+parentSql+')',id,day());
const childGuard=(db,id,parent)=>assert(db,'SELECT count(*) FROM profiles p WHERE p.id=? AND '+childScope,id,parent);
function addAudit(db,s,parent,id,action,requestId,hash){return db.prepare('INSERT INTO playza_family_audit(id,actor_id,guardian_id,child_id,action,request_hash,created_at) VALUES(?,?,?,?,?,?,?)').bind(requestId,s.account.id,parent,id,action,hash,now())}
const adminGuard=(db,s)=>assert(db,sessionSql+" AND lower(json_extract(u.record_json,'$.email'))=?",s.account.id,s.hash,s.account.email.toLowerCase());
async function list(db,parent){
 const r=await db.prepare('SELECT '+fields+',a.name academy_name, (SELECT COUNT(*) FROM payments x WHERE x.member_id=p.id) payment_count, (SELECT COALESCE(sum(x.amount),0) FROM payments x WHERE x.member_id=p.id) total_paid,(SELECT max(x.payment_date) FROM payments x WHERE x.member_id=p.id) last_payment,(SELECT count(DISTINCT att.session_id) FROM attendance att JOIN training_sessions t ON t.id=att.session_id WHERE att.member_id=p.id AND att.is_present=1 AND COALESCE(t.status,\'\')<>\'canceled\' AND t.date>=(SELECT max(x.payment_date) FROM payments x WHERE x.member_id=p.id)) used_sessions,(SELECT count(DISTINCT att.session_id) FROM attendance att JOIN training_sessions t ON t.id=att.session_id WHERE att.member_id=p.id AND att.is_present=1 AND COALESCE(t.status,\'\')<>\'canceled\' AND t.date>=date(?,\'-30 days\') AND t.date<=?) attended30d FROM profiles p LEFT JOIN academies a ON a.id=p.academy_id WHERE '+childScope+' ORDER BY p.created_at DESC,p.id LIMIT 101').bind(day(),day(),parent).all();
 if(r.results.length>100)fail('FAMILY_PAGINATION_REQUIRED',409);
 return r.results.map(shape);
}
async function detail(db,parent,id,parentProfile){
 const [child,payments,attendance,evaluations,goals,badges,activity,record,dates]=await db.batch([
  db.prepare('SELECT '+fields+',p.checkin_code,a.name academy_name FROM profiles p LEFT JOIN academies a ON a.id=p.academy_id WHERE p.id=? AND '+childScope).bind(id,parent),
  db.prepare('SELECT x.id,x.amount,x.payment_date,x.membership_type,x.subscription_sessions FROM payments x JOIN profiles p ON p.id=x.member_id WHERE p.id=? AND '+childScope+' ORDER BY x.payment_date DESC,x.created_at DESC,x.id DESC LIMIT 201').bind(id,parent),
  db.prepare('SELECT x.id,x.is_present,t.id session_id,t.date,t.time,t.location,t.status FROM attendance x JOIN training_sessions t ON t.id=x.session_id JOIN profiles p ON p.id=x.member_id WHERE p.id=? AND '+childScope+' ORDER BY t.date DESC,t.time DESC,x.id DESC LIMIT 501').bind(id,parent),
  db.prepare('SELECT e.id,e.evaluation_date,e.technique,e.tactics,e.fitness,e.attitude,e.notes,c.name coach_name FROM player_evaluations e JOIN profiles p ON p.id=e.member_id LEFT JOIN coaches c ON c.id=e.evaluated_by AND c.academy_id=e.academy_id WHERE p.id=? AND '+childScope+' ORDER BY e.evaluation_date DESC,e.id DESC LIMIT 100').bind(id,parent),
  db.prepare('SELECT g.id,g.title,g.notes,g.target_date,g.progress FROM training_goals g JOIN profiles p ON p.id=g.member_id WHERE p.id=? AND '+childScope+' ORDER BY g.updated_at DESC,g.id DESC LIMIT 100').bind(id,parent),
  db.prepare('SELECT b.id,b.badge_type,b.badge_name,b.description,b.icon FROM member_badges b JOIN profiles p ON p.id=b.member_id WHERE p.id=? AND '+childScope+' ORDER BY b.earned_at DESC,b.id DESC LIMIT 100').bind(id,parent),
  db.prepare('SELECT x.id,x.activity_type,x.description,x.created_at FROM activity_feed x JOIN profiles p ON p.id=x.member_id WHERE p.id=? AND '+childScope+' ORDER BY x.created_at DESC,x.id DESC LIMIT 15').bind(id,parent),
  db.prepare("SELECT COUNT(*) played,COALESCE(SUM(g.result_a>g.result_b),0) wins,COALESCE(SUM(g.result_a<g.result_b),0) losses,COALESCE(SUM(g.result_a=g.result_b),0) draws FROM friendly_games g WHERE g.status='completed' AND g.result_a IS NOT NULL AND g.result_b IS NOT NULL AND EXISTS(SELECT 1 FROM friendly_game_participants f JOIN profiles p ON p.id=f.member_id WHERE f.game_id=g.id AND p.id=? AND "+childScope+")").bind(id,parent),
  db.prepare("SELECT DISTINCT t.date FROM attendance x JOIN training_sessions t ON t.id=x.session_id JOIN profiles p ON p.id=x.member_id WHERE p.id=? AND "+childScope+" AND x.is_present=1 AND COALESCE(t.status,'')<>'canceled' AND t.date<=? ORDER BY t.date").bind(id,parent,day())
 ]);
 if(child.results.length!==1)fail('FAMILY_MEMBER_NOT_FOUND',404);
 // Aggregate exact counts separately from bounded display history.
 const overview=(await list(db,parent)).find(c=>c.id===id);if(!overview)fail('FAMILY_MEMBER_NOT_FOUND',404);
 const ordered=dates.results.map(r=>r.date).filter(d=>typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&d>'1900-01-01'&&Number.isFinite(Date.parse(d+'T12:00:00Z'))),set=new Set(ordered);let best=0,run=0,previous=null,current=0;
 const prev=d=>new Date(Date.parse(d+'T12:00:00Z')-86400000).toISOString().slice(0,10);
 for(const d of ordered){run=prev(d)===previous?run+1:1;best=Math.max(best,run);previous=d;}
 let cursor=day();if(!set.has(cursor))cursor=prev(cursor);while(set.has(cursor)){current++;cursor=prev(cursor);}
 return {child:shape({...child.results[0],...overview}),payments:payments.results.slice(0,200),attendance:attendance.results.slice(0,500).map(x=>({...x,is_present:!!x.is_present})),evaluations:evaluations.results,goals:goals.results,badges:badges.results,activity:activity.results,record:record.results[0],streaks:{current,best},canRenew:!!(parentProfile.is_active&&parentProfile.academy_id&&parentProfile.academy_id===overview.academy_id&&overview.is_active),historyLimited:payments.results.length>200||attendance.results.length>500};
}
export async function accountFamily(db,s,input){
 const action=input.action,admin=['admin-list','admin-set-parent','admin-save'].includes(action);
 if(admin&&!isPlatformAdmin(s.account))fail('ADMIN_REQUIRED',403);
 const parent=admin?input.parentId:s.account.id;
 if(!uuid(parent))fail('INVALID_PARENT');
 if(admin&&action==='admin-list'){
  const p=await db.prepare("SELECT p.role,p.guardian_id,p.is_parent,CASE WHEN u.id IS NOT NULL THEN p.email ELSE NULL END email FROM profiles p LEFT JOIN _playza_auth_users u ON u.id=p.id WHERE p.id=?").bind(parent).first();
  if(!p)fail('FAMILY_MEMBER_NOT_FOUND',404);
  return {parent:{...p,is_parent:!!p.is_parent},children:await list(db,parent)};
 }
 const p=await db.prepare(parentSql).bind(parent,day()).first();
 if(action==='list')return {children:p?await list(db,parent):[],canAdd:!!(p?.academy_id&&p.is_active),eligible:!!p};
 if(!p)fail('VERIFIED_ADULT_MEMBER_REQUIRED',403);
 if(action==='detail'){
  if(!uuid(input.childId))fail('INVALID_FAMILY_MEMBER');return detail(db,parent,input.childId,p);
 }
 if(!['add','update','remove','admin-set-parent','admin-save'].includes(action))fail('INVALID_FAMILY_ACTION');
 const guard=admin?adminGuard(db,s):assert(db,sessionSql,s.account.id,s.hash);
 if(action==='admin-set-parent'){
  if(typeof input.enabled!=='boolean')fail('INVALID_PARENT_CLASSIFICATION');
  const steps=[guard,parentGuard(db,parent)];
  if(!input.enabled)steps.push(assert(db,'SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM profiles WHERE guardian_id=?) THEN 1 ELSE 0 END',parent));
  try{await db.batch([...steps,db.prepare('UPDATE profiles SET is_parent=? WHERE id=?').bind(Number(input.enabled),parent)])}catch{fail('FAMILY_CONFLICT',409)}
  return {ok:true};
 }
 const requestId=input.requestId;
 if(!uuid(requestId))fail('REQUEST_ID_REQUIRED');
 const hash=await sha256(JSON.stringify({action,parent,childId:input.childId??null,details:input.details??null,confirmed:input.confirmed??false}));
 const prior=await db.prepare('SELECT actor_id,guardian_id,child_id,action,request_hash FROM playza_family_audit WHERE id=?').bind(requestId).first();
 if(prior){if(prior.actor_id===s.account.id&&prior.guardian_id===parent&&prior.action===action&&prior.request_hash===hash)return {id:prior.child_id,ok:true,replayed:true};fail('REQUEST_ID_REUSED',409)}
 const steps=[guard,parentGuard(db,parent)];
 const isNew=action==='add'||action==='admin-save'&&!input.childId;
 const id=isNew?crypto.randomUUID():input.childId;
 if(!uuid(id)||id===parent)fail('INVALID_FAMILY_MEMBER');
 if(action==='remove'){
  if(input.confirmed!==true)fail('CONFIRM_FAMILY_UNLINK');
  steps.push(childGuard(db,id,parent),db.prepare('UPDATE profiles SET guardian_id=NULL WHERE id=? AND guardian_id=?').bind(id,parent),addAudit(db,s,parent,id,action,requestId,hash));
 }else{
  const d=details(input.details,admin);
  if(isNew&&input.confirmed!==true)fail('GUARDIAN_CONFIRMATION_REQUIRED');
  const old=isNew?null:await db.prepare('SELECT p.academy_id,p.is_active FROM profiles p WHERE p.id=? AND '+childScope).bind(id,parent).first();
  if(!isNew&&!old)fail('FAMILY_MEMBER_NOT_FOUND',404);
  const academy=admin?(input.details.academy_id||null):isNew?p.academy_id:old.academy_id;
  if(academy!==null&&!uuid(academy))fail('INVALID_ACADEMY');
  if(isNew&&!admin&&(!academy||!p.is_active))fail('ACTIVE_ACADEMY_MEMBERSHIP_REQUIRED',409);
  if(academy)steps.push(assert(db,'SELECT count(*) FROM academies WHERE id=?',academy));
  if(isNew){
   steps.push(assert(db,'SELECT CASE WHEN (SELECT count(*) FROM profiles WHERE guardian_id=?)<100 THEN 1 ELSE 0 END',parent));
   if(!admin)steps.push(assert(db,'SELECT count(*) FROM profiles WHERE id=? AND academy_id=? AND is_active=1',parent,academy));
   steps.push(assert(db,'SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM profiles WHERE id=?) AND NOT EXISTS(SELECT 1 FROM _playza_auth_users WHERE id=?) THEN 1 ELSE 0 END',id,id),
    db.prepare("INSERT INTO profiles(id,guardian_id,role,email,name,nickname,gender,birth_date,phone,academy_id,join_date,created_at,membership_type,subscription_sessions,sessions_attended,is_active,community_visible,notify_game_alerts,member_plan,availability_days,interested_sports,is_parent,checkin_code) VALUES(?,?,'member',NULL,?,?,?,?,?,?,?,?,'full',0,0,?,0,0,'free','[]','[]',0,?)").bind(id,parent,d.name,d.nickname,d.gender,d.birth_date,d.phone,academy,day(),now(),Number(!!academy),crypto.randomUUID().replaceAll('-','').toUpperCase()),
    db.prepare('UPDATE profiles SET is_parent=1 WHERE id=?').bind(parent));
  }else{
   steps.push(childGuard(db,id,parent),assert(db,'SELECT count(*) FROM profiles WHERE id=? AND academy_id IS ?',id,old.academy_id));
   if(admin&&academy!==old.academy_id){
    // Never relocate a historical membership or outstanding obligations.
    for(const t of ['payments','attendance','session_bookings','renewal_requests','player_evaluations','academy_training_bookings','academy_member_details'])steps.push(assert(db,'SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM '+t+' WHERE member_id=?) THEN 1 ELSE 0 END',id));
   }
   steps.push(db.prepare('UPDATE profiles SET name=?,nickname=CASE WHEN ?=1 THEN nickname ELSE ? END,gender=?,birth_date=?,phone=?,academy_id=?,is_active=?,branch_id=CASE WHEN academy_id IS NOT ? THEN NULL ELSE branch_id END WHERE id=? AND guardian_id=?').bind(d.name,Number(admin||input.details.nickname===undefined),d.nickname,d.gender,d.birth_date,d.phone,academy,academy===old.academy_id?old.is_active:Number(!!academy),academy,id,parent));
  }
  steps.push(addAudit(db,s,parent,id,action,requestId,hash));
 }
 try{await db.batch(steps)}catch{fail('FAMILY_CONFLICT',409)}
 return {id,ok:true};
}
