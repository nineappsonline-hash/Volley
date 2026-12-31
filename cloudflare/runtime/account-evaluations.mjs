import {ApiError,uuid} from './security.mjs';
import {requireAcademyPermission,academyPermissionGuard} from './academy-permissions.mjs';
const fail=(code,status=400)=>{throw new ApiError(status,code)};
const fields=['technique','tactics','fitness','attitude'];
async function member(db,id){if(!uuid(id))fail('INVALID_MEMBER');const p=await db.prepare('SELECT id,academy_id,role FROM profiles WHERE id=?').bind(id).first();if(!p)fail('MEMBER_NOT_FOUND',404);return p;}
const check=(db,sql,...args)=>db.prepare('INSERT OR REPLACE INTO playza_runtime_assert(id,ok) VALUES(1,('+sql+'))').bind(...args);
export async function accountEvaluations(db,s,input){
 const action=input.action;
 if(action==='list'||action==='coaches'){
  const m=await member(db,input.memberId),own=m.id===s.account.id;
  if(action==='coaches'||!own){if(!m.academy_id)fail('ACADEMY_PERMISSION_REQUIRED',403);await requireAcademyPermission(db,s,m.academy_id,'owner');}
  if(action==='coaches'){const {results}=await db.prepare('SELECT id,name FROM coaches WHERE academy_id=? ORDER BY name,id').bind(m.academy_id).all();return {coaches:results};}
  const q="SELECT e.*,c.name coach_name FROM player_evaluations e LEFT JOIN coaches c ON c.id=e.evaluated_by AND c.academy_id=e.academy_id WHERE e.member_id=?"+(own?'':' AND e.academy_id=?')+' ORDER BY e.evaluation_date DESC,e.created_at DESC,e.id DESC';
  return {evaluations:(await db.prepare(q).bind(m.id,...(own?[]:[m.academy_id])).all()).results};
 }
 if(!['save','delete'].includes(action))fail('INVALID_EVALUATION_ACTION');
 if(action==='delete'){
  if(!uuid(input.id))fail('INVALID_EVALUATION');const r=await db.prepare('SELECT id,academy_id,member_id FROM player_evaluations WHERE id=?').bind(input.id).first();if(!r||!r.academy_id)fail('EVALUATION_NOT_FOUND',404);
  await requireAcademyPermission(db,s,r.academy_id,'owner');
  try{await db.batch([academyPermissionGuard(db,s,r.academy_id,'owner'),db.prepare('DELETE FROM player_evaluations WHERE id=? AND academy_id=?').bind(r.id,r.academy_id)])}catch{fail('EVALUATION_CONFLICT',409)}
  return {ok:true};
 }
 const m=await member(db,input.memberId);if(m.role!=='member'||!uuid(m.academy_id))fail('MEMBER_REQUIRED',403);await requireAcademyPermission(db,s,m.academy_id,'owner');
 const id=input.id??crypto.randomUUID(),date=input.evaluation_date,coach=input.evaluated_by??null,notes=input.notes??null;
 if(!uuid(id)||typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date+'T00:00:00Z'))||new Date(date+'T00:00:00Z').toISOString().slice(0,10)!==date||date>'9999-12-31'||fields.some(k=>!Number.isInteger(input[k])||input[k]<1||input[k]>5)||coach!==null&&!uuid(coach)||notes!==null&&(typeof notes!=='string'||notes.length>2000))fail('INVALID_EVALUATION');
 const before=await db.prepare('SELECT id,member_id,academy_id FROM player_evaluations WHERE id=?').bind(id).first();if(before&&(before.member_id!==m.id||before.academy_id!==m.academy_id))fail('EVALUATION_SCOPE_MISMATCH',403);
 const guard=[academyPermissionGuard(db,s,m.academy_id,'owner'),check(db,'SELECT count(*) FROM profiles WHERE id=? AND academy_id=? AND role=\'member\'',m.id,m.academy_id)];
 if(coach)guard.push(check(db,'SELECT count(*) FROM coaches WHERE id=? AND academy_id=?',coach,m.academy_id));
 const values=[coach,date,...fields.map(k=>input[k]),notes?.trim()||null];
 const update=db.prepare('UPDATE player_evaluations SET evaluated_by=?,evaluation_date=?,technique=?,tactics=?,fitness=?,attitude=?,notes=? WHERE id=? AND member_id=? AND academy_id=?').bind(...values,id,m.id,m.academy_id);
 const insert=db.prepare('INSERT INTO player_evaluations(id,academy_id,member_id,evaluated_by,evaluation_date,technique,tactics,fitness,attitude,notes,created_at) SELECT ?,?,?,?,?,?,?,?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM player_evaluations WHERE id=?)').bind(id,m.academy_id,m.id,...values,new Date().toISOString(),id);
 try{await db.batch([...guard,check(db,'SELECT count(*) FROM (SELECT 1 WHERE NOT EXISTS(SELECT 1 FROM player_evaluations WHERE id=?) OR EXISTS(SELECT 1 FROM player_evaluations WHERE id=? AND member_id=? AND academy_id=?))',id,id,m.id,m.academy_id),update,insert])}catch{fail('EVALUATION_CONFLICT',409)}
 return {ok:true,id};
}
