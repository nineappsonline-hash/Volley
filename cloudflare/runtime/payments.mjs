import { ApiError, uuid } from './security.mjs';
import { reservationPlan, cairoStart, piastres } from './games.mjs';

export async function expireHolds(db) {
  await db.batch([
    db.prepare(`UPDATE kashier_orders SET status='expired',details=json_set(details,'$.hold_released',1)
      WHERE request_key LIKE 'rt:%' AND status='pending' AND transaction_id IS NULL AND julianday(expires_at)<=julianday('now')`),
    db.prepare(`DELETE FROM friendly_game_participants WHERE sponsor_participant_id IN (
      SELECT p.id FROM friendly_game_participants p JOIN kashier_orders o ON o.target_id=p.id
      WHERE o.request_key LIKE 'rt:%' AND o.status='expired' AND o.transaction_id IS NULL AND p.pay_status='unpaid' AND p.pay_method='kashier'
    ) AND pay_status='unpaid' AND pay_method='kashier'`),
    db.prepare(`DELETE FROM friendly_game_participants WHERE id IN (
      SELECT o.target_id FROM kashier_orders o WHERE o.request_key LIKE 'rt:%' AND o.status='expired' AND o.transaction_id IS NULL
    ) AND pay_status='unpaid' AND pay_method='kashier'`),
    db.prepare(`UPDATE friendly_games SET status=CASE WHEN (SELECT count(*) FROM friendly_game_participants p WHERE p.game_id=friendly_games.id AND p.is_waitlisted=0)>=max_players THEN 'full' ELSE 'open' END WHERE status IN ('open','full')`),
  ]);
}
export async function prepareCheckout(db,account,input) {
  await expireHolds(db);
  const requestKey='rt:share:'+input.requestId;
  const plan=await reservationPlan(db,account,input,true);
  if(plan.previous){
    const order=await db.prepare('SELECT id,amount,currency,mode,status,expires_at FROM kashier_orders WHERE user_id=? AND request_key=?').bind(account.id,requestKey).first();
    if(!order||order.status!=='pending'||Date.parse(order.expires_at)<=Date.now())throw new ApiError(409,'CHECKOUT_EXPIRED_OR_COMPLETED');
    return order;
  }
  if(!Number.isSafeInteger(plan.amountPiastres)||plan.amountPiastres<=0)throw new ApiError(409,'NO_PAYABLE_BALANCE');
  const expiry=new Date(Math.min(Date.now()+900000,cairoStart(plan.game.game_date,plan.game.start_time))).toISOString();
  if(Date.parse(expiry)<Date.now()+30000)throw new ApiError(409,'GAME_STARTING');
  const order={id:crypto.randomUUID(),amount:plan.amountPiastres/100,currency:'EGP',mode:'test',status:'pending',expires_at:expiry};
  plan.commands.push(db.prepare(`INSERT INTO kashier_orders(id,user_id,kind,target_id,request_key,details,amount,currency,mode,status,expires_at,created_at)
    VALUES (?,?,'share',?,?,?,?,?,'test','pending',?,?)`).bind(order.id,account.id,plan.id,requestKey,JSON.stringify({game_id:plan.game.id,new_player:true,guests:input.guests??[],label:plan.game.title}),order.amount,'EGP',expiry,plan.now));
  try{await db.batch(plan.commands);}catch(error){
    const existing=await db.prepare('SELECT id,amount,currency,mode,status,expires_at FROM kashier_orders WHERE user_id=? AND request_key=?').bind(account.id,requestKey).first();
    if(existing?.status==='pending'){
      const request=await db.prepare('SELECT input_hash FROM playza_runtime_booking_requests WHERE user_id=? AND request_id=?').bind(account.id,plan.requestId).first();
      if(request?.input_hash===plan.inputHash)return existing;
    }
    if(/GAME_FULL/.test(String(error)))throw new ApiError(409,'GAME_FULL');
    throw new ApiError(409,'CHECKOUT_CONFLICT');
  }
  return order;
}
export async function settlePayment(db,input) {
  if(!uuid(input.orderId)||typeof input.transactionId!=='string'||input.transactionId.trim().length<1||input.transactionId.length>200||input.currency!=='EGP'||input.mode!=='test')throw new ApiError(400,'INVALID_PAYMENT');
  const order=await db.prepare('SELECT * FROM kashier_orders WHERE id=?').bind(input.orderId).first();
  if(!order||order.mode!=='test'||order.currency!==input.currency||piastres(order.amount)!==piastres(input.amount))throw new ApiError(409,'PAYMENT_MISMATCH');
  if(['paid','review_required'].includes(order.status)){
    if(order.transaction_id!==input.transactionId)throw new ApiError(409,'TRANSACTION_MISMATCH');
    return {status:order.status,replayed:true};
  }
  // Other payment products remain disabled until their fulfillment invariants
  // have been ported. Never mark an unsupported payment paid.
  if(order.kind!=='share'||!order.request_key?.startsWith('rt:'))throw new ApiError(501,'PAYMENT_KIND_NOT_MIGRATED');
  const details=JSON.parse(order.details),game=await db.prepare('SELECT * FROM friendly_games WHERE id=?').bind(details.game_id).first();
  const canFulfill=game&&['open','full'].includes(game.status)&&cairoStart(game.game_date,game.start_time)>Date.now()&&!details.hold_released;
  const now=new Date().toISOString();
  const commands=[
    db.prepare(`UPDATE kashier_orders SET status='processing',transaction_id=? WHERE id=? AND mode='test' AND transaction_id IS NULL AND status NOT IN ('paid','review_required')`).bind(input.transactionId,order.id),
    db.prepare('INSERT OR REPLACE INTO playza_runtime_assert(id,ok) VALUES (1,changes())'),
    db.prepare(`UPDATE friendly_game_participants SET pay_status='approved',pay_method='kashier'
      WHERE ?=1 AND id=? AND member_id=? AND game_id=? AND pay_status='unpaid' AND pay_method='kashier'
      AND round((share_amount+(SELECT coalesce(sum(g.share_amount),0) FROM friendly_game_participants g WHERE g.sponsor_participant_id=?))*100)=?
      AND EXISTS(SELECT 1 FROM friendly_games fg WHERE fg.id=? AND fg.status IN ('open','full') AND fg.game_date IS ? AND fg.start_time IS ?)`)
      .bind(canFulfill?1:0,order.target_id,order.user_id,details.game_id,order.target_id,piastres(order.amount),details.game_id,game?.game_date??null,game?.start_time??null),
    db.prepare(`UPDATE kashier_orders SET status=CASE WHEN changes()=1 THEN 'paid' ELSE 'review_required' END,paid_at=? WHERE id=?`).bind(now,order.id),
    db.prepare(`UPDATE friendly_game_participants SET pay_status='approved',pay_method='kashier' WHERE sponsor_participant_id=? AND EXISTS(SELECT 1 FROM kashier_orders o WHERE o.id=? AND o.status='paid')`).bind(order.target_id,order.id),
    db.prepare(`INSERT INTO playza_runtime_outbox(event_key,event_type,payload,created_at) VALUES (?,'payment_received',?,?)`).bind('payment:'+order.id,JSON.stringify({orderId:order.id}),now),
  ];
  try{await db.batch(commands);}catch(error){
    const replay=await db.prepare('SELECT status,transaction_id FROM kashier_orders WHERE id=?').bind(order.id).first();
    if(replay?.transaction_id===input.transactionId&&['paid','review_required'].includes(replay.status))return {status:replay.status,replayed:true};
    throw new ApiError(409,'PAYMENT_CONFLICT');
  }
  const updated=await db.prepare('SELECT status FROM kashier_orders WHERE id=?').bind(order.id).first();
  return {status:updated.status,replayed:false};
}
