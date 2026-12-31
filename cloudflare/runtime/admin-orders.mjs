import {ApiError} from './security.mjs';
import {accountRole} from './account.mjs';

// Review-only payment list; state transitions remain disabled pending signed
// Kashier fulfillment and refunds. Never expose this to normal player sessions.
export async function adminOrders(db,session) {
 if(accountRole(session.account)!=='super_admin')throw new ApiError(403,'ADMIN_REQUIRED');
 const result=await db.prepare(`SELECT id,kind,target_id,user_id,status,details,amount,currency,mode,transaction_id,paid_at,created_at
 FROM kashier_orders ORDER BY created_at DESC,id DESC LIMIT 1000`).all();
 return {orders:result.results.map(row=>{
  let details={};try{details=typeof row.details==='string'?JSON.parse(row.details):row.details??{};}catch{}
  return {...row,details,amount:Number(row.amount??0)};
 })};
}
