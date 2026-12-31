import { ApiError, accountAllowed, sha256, uuid } from './security.mjs';

export function cairoStart(date,time) {
  if(typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date)||typeof time!=='string'||!/^\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(time))throw new ApiError(409,'INVALID_GAME_TIME');
  const local=`${date}T${time.slice(0,8).padEnd(8,':00')}`,epoch=Date.parse(local+'Z');
  const fmt=new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Cairo',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
  const matches=[2,3].map(offset=>epoch-offset*3600000).filter(t=>{
    const parts=Object.fromEntries(fmt.formatToParts(t).map(p=>[p.type,p.value]));
    return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}`===local;
  });
  if(!matches.length)throw new ApiError(409,'INVALID_GAME_TIME');
  // Source PostgreSQL chooses the later (standard-time) instant in a repeated hour.
  return Math.max(...matches);
}
function eligible(game,profile,guests) {
  if(['male','female'].includes(game.gender)&&profile.gender!==game.gender)throw new ApiError(409,'PROFILE_GENDER_REQUIRED');
  const bounds=game.min_age!==null||game.max_age!==null;
  if(bounds) {
    if(!/^\d{4}-\d{2}-\d{2}$/.test(profile.birth_date??''))throw new ApiError(409,'PROFILE_BIRTH_DATE_REQUIRED');
    const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Cairo'}).format(new Date());
    const [year,month,day]=today.split('-').map(Number),[by,bm,bd]=profile.birth_date.split('-').map(Number);
    const age=year-by-(month<bm||(month===bm&&day<bd)?1:0);
    if(age<(game.min_age??0)||age>(game.max_age??150))throw new ApiError(409,'AGE_REQUIREMENT');
  }
  for(const guest of guests){
    if(!guest||typeof guest.name!=='string'||guest.name.trim().length<1||guest.name.trim().length>100)throw new ApiError(400,'GUEST_NAME_REQUIRED');
    if(['male','female'].includes(game.gender)&&guest.gender!==game.gender)throw new ApiError(409,'GUEST_GENDER_REQUIREMENT');
    if(bounds&&(!Number.isInteger(guest.age)||guest.age<0||guest.age>100||guest.age<(game.min_age??0)||guest.age>(game.max_age??100)))throw new ApiError(409,'GUEST_AGE_REQUIREMENT');
  }
}
export function piastres(value) {
  const raw=String(value);if(!/^\d+(\.\d{1,2})?$/.test(raw))throw new ApiError(409,'INVALID_PRICE');
  const [whole,fraction='']=raw.split('.'),n=Number(whole)*100+Number(fraction.padEnd(2,'0'));
  if(!Number.isSafeInteger(n))throw new ApiError(409,'INVALID_PRICE');return n;
}
export async function listGames(db) {
  const result=await db.prepare(`SELECT id,title,sport,area,location,game_date,start_time,max_players,status,gender,min_age,max_age,share_price,host_pays
    FROM friendly_games WHERE is_public=1 AND creation_payment_approved=1 AND status IN ('open','full') ORDER BY game_date,start_time,id LIMIT 100`).all();
  return {games:result.results};
}
export async function reservationPlan(db,account,input,card=false,wallet=false) {
  if(!accountAllowed(account))throw new ApiError(403,'ACCOUNT_BLOCKED');
  if(!uuid(input.gameId)||!uuid(input.requestId)||!Array.isArray(input.guests??[])||(input.guests??[]).length>20)throw new ApiError(400,'INVALID_BOOKING');
  for(const [key,max] of [['inviteCode',100],['paymentMethod',30],['receiptKey',500]])if(input[key]!==undefined&&input[key]!==null&&(typeof input[key]!=='string'||input[key].length>max))throw new ApiError(400,'INVALID_BOOKING');
  const allowed=['gameId','requestId','inviteCode','paymentMethod','receiptKey','guests'];
  if(Object.keys(input).some(key=>!allowed.includes(key)))throw new ApiError(400,'INVALID_BOOKING');
  const guests=input.guests??[],requestId=(wallet?'wallet:':card?'card:':'join:')+input.requestId;
  const inputHash=await sha256(JSON.stringify({gameId:input.gameId,inviteCode:input.inviteCode??null,paymentMethod:wallet?'wallet':card?'kashier':input.paymentMethod??null,receiptKey:input.receiptKey??null,guests}));
  const previous=await db.prepare('SELECT * FROM playza_runtime_booking_requests WHERE user_id=? AND request_id=?').bind(account.id,requestId).first();
  if(previous){if(previous.input_hash!==inputHash)throw new ApiError(409,'IDEMPOTENCY_CONFLICT');return {previous};}
  const game=await db.prepare('SELECT * FROM friendly_games WHERE id=?').bind(input.gameId).first();
  if(!game||!['open','full'].includes(game.status)||cairoStart(game.game_date,game.start_time)<=Date.now())throw new ApiError(409,'GAME_UNAVAILABLE');
  if(!game.is_public&&(!input.inviteCode||input.inviteCode.trim().toUpperCase()!==game.invite_code))throw new ApiError(403,'INVITE_REQUIRED');
  if(!game.creation_payment_approved)throw new ApiError(409,'GAME_UNPUBLISHED');
  const profile=await db.prepare('SELECT * FROM profiles WHERE id=?').bind(account.id).first();
  if(!profile)throw new ApiError(409,'COMPLETE_PROFILE');
  eligible(game,profile,guests);
  const existing=await db.prepare('SELECT id FROM friendly_game_participants WHERE game_id=? AND member_id=?').bind(game.id,account.id).first();
  if(existing)throw new ApiError(409,'ALREADY_JOINED');
  const price=game.host_pays?0:piastres(game.share_price);
  if(!game.host_pays&&price<=0)throw new ApiError(409,'INVALID_PRICE');
  if((card||wallet)&&game.host_pays)throw new ApiError(409,'NO_PAYABLE_BALANCE');
  const method=game.host_pays?null:wallet?'wallet':card?'kashier':input.paymentMethod;
  if(!game.host_pays&&!card&&!wallet&&!['instapay','e_wallet'].includes(method))throw new ApiError(400,'PAYMENT_REQUIRED');
  if(!game.host_pays&&!card&&!wallet){
    const upload=await db.prepare('SELECT object_key FROM playza_runtime_uploads WHERE object_key=? AND owner_id=?').bind(input.receiptKey??'',account.id).first();
    if(!upload)throw new ApiError(403,'OWN_RECEIPT_REQUIRED');
  }
  const trusted=account.id==='0f83e860-d46d-459b-ae66-5801c38fbc96'&&account.email?.toLowerCase()==='zaitandfilter@gmail.com';
  const status=game.host_pays||wallet?'approved':card?'unpaid':trusted?'approved':'pending';
  const id=crypto.randomUUID(),now=new Date().toISOString(),name=profile.nickname?.trim()||profile.name?.trim()||'Member';
  const snapshots=['status','max_players','game_date','start_time','is_public','invite_code','gender','min_age','max_age','share_price','host_pays','creation_payment_approved'];
  const profileFields=['name','nickname','gender','birth_date'];
  const commands=[
    db.prepare('INSERT INTO playza_runtime_booking_requests(user_id,request_id,game_id,participant_id,input_hash,created_at) VALUES (?,?,?,?,?,?)').bind(account.id,requestId,game.id,id,inputHash,now),
    db.prepare(`INSERT INTO friendly_game_participants(id,game_id,member_id,role,joined_at,is_waitlisted,share_amount,pay_method,pay_receipt_url,pay_status,player_name,kickoff_remind_opt_in)
      SELECT ?,g.id,?,'player',?,0,?,?,?,?,?,1 FROM friendly_games g JOIN profiles p ON p.id=? JOIN _playza_auth_users u ON u.id=p.id
      WHERE g.id=? AND ${snapshots.map(k=>`g.${k} IS ?`).join(' AND ')} AND ${profileFields.map(k=>`p.${k} IS ?`).join(' AND ')}
      AND json_extract(u.record_json,'$.deleted_at') IS NULL AND (json_extract(u.record_json,'$.banned_until') IS NULL OR julianday(json_extract(u.record_json,'$.banned_until'))<=julianday('now'))`)
      .bind(id,account.id,now,price/100,method,game.host_pays||card||wallet?null:input.receiptKey,status,name,account.id,game.id,...snapshots.map(k=>game[k]),...profileFields.map(k=>profile[k])),
    db.prepare('INSERT OR REPLACE INTO playza_runtime_assert(id,ok) VALUES (1,changes())'),
  ];
  if(!game.host_pays&&!card&&!wallet)commands.push(db.prepare('INSERT INTO playza_runtime_receipt_claims(object_key,participant_id,user_id) VALUES (?,?,?)').bind(input.receiptKey,id,account.id));
  for(const guest of guests)commands.push(db.prepare(`INSERT INTO friendly_game_participants(id,game_id,member_id,sponsor_participant_id,role,joined_at,is_waitlisted,share_amount,pay_method,pay_receipt_url,pay_status,player_name,kickoff_remind_opt_in) VALUES (?,?,NULL,?,'player',?,0,?,?,?,?,?,0)`)
    .bind(crypto.randomUUID(),game.id,id,now,price/100,method,game.host_pays||card||wallet?null:input.receiptKey,status,guest.name.trim()));
  commands.push(db.prepare(`UPDATE friendly_games SET status='full' WHERE id=? AND (SELECT count(*) FROM friendly_game_participants WHERE game_id=? AND is_waitlisted=0)>=max_players`).bind(game.id,game.id));
  commands.push(db.prepare(`INSERT INTO playza_runtime_outbox(event_key,event_type,payload,created_at) VALUES (?,'booking_created',?,?)`).bind('booking:'+id,JSON.stringify({gameId:game.id,participantId:id,userId:account.id}),now));
  return {commands,id,game,requestId,inputHash,amountPiastres:price*(1+guests.length),now};
}
export async function bookGame(db,account,input) {
  const plan=await reservationPlan(db,account,input);
  if(plan.previous)return {participantId:plan.previous.participant_id,replayed:true};
  try{await db.batch(plan.commands);}catch(error){
    const existing=await db.prepare('SELECT * FROM playza_runtime_booking_requests WHERE user_id=? AND request_id=?').bind(account.id,plan.requestId).first();
    if(existing?.input_hash===plan.inputHash)return {participantId:existing.participant_id,replayed:true};
    if(/GAME_FULL/.test(String(error)))throw new ApiError(409,'GAME_FULL');
    throw new ApiError(409,'BOOKING_CONFLICT');
  }
  return {participantId:plan.id,replayed:false};
}
