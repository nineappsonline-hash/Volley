import {ApiError,uuid} from './security.mjs';
import {bookGame} from './games.mjs';

// Preview-only: allow a player to reserve host-funded free places using the
// existing atomic, idempotent booking plan. A paid game cannot fall back to
// Supabase in Cloudflare mode, and needs the dedicated receipt/Kashier path.
export async function accountFreeBooking(db,session,input) {
 if(!input || typeof input!=='object' || Array.isArray(input)||
    !uuid(input.gameId)||!uuid(input.requestId) ||
    Object.keys(input).some(k=>!['gameId','requestId','inviteCode','guests'].includes(k)))
   throw new ApiError(400,'INVALID_BOOKING');
 const game=await db.prepare('SELECT id,host_pays FROM friendly_games WHERE id=?').bind(input.gameId).first();
 if(!game)throw new ApiError(409,'GAME_UNAVAILABLE');
 if(game.host_pays!==1)throw new ApiError(501,'PAID_BOOKING_NOT_READY');
 const guests=input.guests??[];
 if(!Array.isArray(guests)||guests.length>20)throw new ApiError(400,'INVALID_BOOKING');
 // The verified session supplies identity; no client-provided user ID is allowed.
 return bookGame(db,session.account,{gameId:input.gameId,requestId:input.requestId,
   ...(input.inviteCode?{inviteCode:input.inviteCode}:{}),guests});
}
