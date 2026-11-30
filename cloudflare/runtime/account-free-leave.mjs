import {ApiError,uuid} from './security.mjs';
import {cairoStart} from './games.mjs';

// Free games only. Paid participation and organizer cancellation require
// refund/notification parity before their Cloudflare mutation is enabled.
// Atomic batch protects guest-group membership, seat counts and outbox state.
export async function accountFreeLeave(db,session,input){
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>k!=='gameId')||!uuid(input.gameId))
  throw new ApiError(400,'INVALID_GAME');
 const userId=session.account.id,game=await db.prepare('SELECT id,title,creator_id,host_pays,game_date,start_time,status FROM friendly_games WHERE id=?').bind(input.gameId).first();
 if(!game)throw new ApiError(404,'GAME_NOT_FOUND');
 if(game.creator_id===userId)throw new ApiError(501,'ORGANIZER_CANCELLATION_NOT_READY');
 if(game.host_pays!==1)throw new ApiError(501,'PAID_LEAVE_NOT_READY');
 if(!['open','full'].includes(game.status)||cairoStart(game.game_date,game.start_time)<=Date.now())throw new ApiError(409,'GAME_NOT_JOINABLE');
 const participation=await db.prepare('SELECT id,role,pay_method,pay_status,is_waitlisted FROM friendly_game_participants WHERE game_id=? AND member_id=?').bind(game.id,userId).first();
 if(!participation)throw new ApiError(409,'NOT_PARTICIPANT');
 if(participation.role==='organizer'||participation.pay_method!==null||participation.pay_status!=='approved'||participation.is_waitlisted)
  throw new ApiError(501,'PAID_LEAVE_NOT_READY');
 const now=new Date().toISOString(),id=participation.id;
 try {
  const result=await db.batch([
   db.prepare(`DELETE FROM friendly_game_participants WHERE game_id=? AND sponsor_participant_id=? AND pay_method IS NULL AND pay_status='approved'`).bind(game.id,id),
   db.prepare(`DELETE FROM friendly_game_participants WHERE id=? AND game_id=? AND member_id=? AND role<>'organizer' AND pay_method IS NULL AND pay_status='approved'`).bind(id,game.id,userId),
   db.prepare('INSERT OR REPLACE INTO playza_runtime_assert(id,ok) VALUES (1,changes())'),
   db.prepare(`UPDATE friendly_games SET status='open' WHERE id=? AND status='full'
     AND (SELECT count(*) FROM friendly_game_participants p WHERE p.game_id=friendly_games.id AND p.is_waitlisted=0)<max_players`).bind(game.id),
   db.prepare("INSERT INTO notifications(id,recipient_id,type,title,body,link,is_read,created_at) VALUES (?,?, 'game_left','Someone left your game',?, '/community',0,?)").bind(crypto.randomUUID(),game.creator_id,'A player left '+String(game.title??'the game').slice(0,100),now),
   db.prepare("INSERT INTO playza_runtime_outbox(event_key,event_type,payload,created_at) VALUES (?,'booking_left',?,?)").bind('left:'+id,JSON.stringify({gameId:game.id,memberId:userId,participantId:id}),now)
  ]);
  if(result[1].meta.changes!==1)throw new Error('STALE_PARTICIPATION');
 } catch(error){if(String(error).includes('STALE_PARTICIPATION'))throw new ApiError(409,'NOT_PARTICIPANT');throw new ApiError(409,'LEAVE_CONFLICT');}
 return {ok:true};
}
