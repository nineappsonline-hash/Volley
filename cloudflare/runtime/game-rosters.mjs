import {ApiError,uuid,confirmedAttendanceSQL} from './security.mjs';
import {rosterAvatar} from './avatars.mjs';
import {skillRollups} from './player-skill-ratings.mjs';

export const CONFIRMED_ROSTER_FIELDS='p.id,p.game_id,p.player_name,p.member_id,p.role,p.sponsor_participant_id,pr.avatar_url,pr.avatar_id,g.sport';
export const CONFIRMED_ROSTER_JOIN=` FROM friendly_game_participants p LEFT JOIN profiles pr ON pr.id=p.member_id JOIN friendly_games g ON g.id=p.game_id
 WHERE ${confirmedAttendanceSQL('p')}`;

export async function formatConfirmedRoster(rows,signingKey){
 return Promise.all(rows.map(async row=>({
   id:row.id,player_name:row.player_name,is_waitlisted:false,is_guest:row.member_id===null,skill_rating:row.skill_rating??null,
   ...(await rosterAvatar(row,signingKey)),
 })));
}
export async function confirmedRoster(db,gameId,signingKey,ratingsEnabled=true){
 const rows=await db.prepare('SELECT '+CONFIRMED_ROSTER_FIELDS+CONFIRMED_ROSTER_JOIN+' AND p.game_id=? ORDER BY p.player_name,p.id LIMIT 100').bind(gameId).all();
 return formatConfirmedRoster(ratingsEnabled?await skillRollups(db,rows.results):rows.results,signingKey);
}
export async function accountGameRoster(db,session,input,signingKey,ratingsEnabled=true){
 const gameId=input.gameId,userId=session.account.id;
 if(!uuid(gameId))throw new ApiError(400,'INVALID_GAME');
 const allowed=await db.prepare(`SELECT g.id FROM friendly_games g WHERE g.id=? AND g.status<>'cancelled' AND
 ((g.is_public=1 AND g.creation_payment_approved=1) OR g.creator_id=? OR EXISTS(
 SELECT 1 FROM friendly_game_participants p WHERE p.game_id=g.id AND p.member_id=?))
 AND NOT EXISTS(SELECT 1 FROM blocks b WHERE b.blocker_id=? AND b.blocked_id=g.creator_id) LIMIT 1`).bind(gameId,userId,userId,userId).first();
 if(!allowed)throw new ApiError(404,'NOT_FOUND');
 return {participants:await confirmedRoster(db,gameId,signingKey,ratingsEnabled)};
}
