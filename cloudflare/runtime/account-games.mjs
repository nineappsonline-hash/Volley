import {confirmedAttendanceSQL,trustedOrganizerAttendanceSQL} from './security.mjs';
import {skillRollups} from './player-skill-ratings.mjs';
import {presentVenueMedia} from './public-media.mjs';
import {CONFIRMED_ROSTER_FIELDS,CONFIRMED_ROSTER_JOIN,formatConfirmedRoster} from './game-rosters.mjs';
const FIELDS='id,creation_payment_approved,creator_id,creator_name,creator_username,creator_nickname,sport,title,description,area,location,game_date,start_time,max_players,min_players,duration_hours,share_price,host_pays,host_total,booking_total,pricing_version,skill_level,is_public,status,created_at,lat,lng,recurrence,source_game_id,result_a,result_b,completed_by,completed_at,playground_id,court_number,gender,min_age,max_age';
export async function accountGames(db,session,signingKey,bucket){
 const mediaCache=new Map();
 const userId=session.account.id,today=new Date().toISOString().slice(0,10);
 const results=await db.batch([
 db.prepare(`SELECT ${FIELDS.split(',').map(f=>'g.'+f).join(',')},
  CASE WHEN g.creator_id=? AND g.is_public=0 AND g.creation_payment_approved=1 AND g.status IN ('open','full') THEN g.invite_code ELSE NULL END invite_code,
  json_object('id',v.id,'name',v.name,'country',v.country,'area',v.area,'governorate',v.governorate,'address',v.address,'lat',v.lat,'lng',v.lng,'location_link',v.location_link,'photos',v.photos,'cover_url',v.cover_url,'_public_media',CASE WHEN v.approval_status='approved' AND (v.academy_id IS NULL OR EXISTS(SELECT 1 FROM academies a WHERE a.id=v.academy_id AND a.is_public=1)) THEN 1 ELSE 0 END) venue_json
  FROM friendly_games g LEFT JOIN venues v ON v.id=g.playground_id
  WHERE g.status IN ('open','full') AND g.game_date>=? AND
  ((g.is_public=1 AND g.creation_payment_approved=1) OR g.creator_id=? OR EXISTS(SELECT 1 FROM friendly_game_participants p WHERE p.game_id=g.id AND (p.member_id=? OR p.sponsor_participant_id IN (SELECT id FROM friendly_game_participants WHERE member_id=?))))
  AND NOT EXISTS(SELECT 1 FROM blocks b WHERE b.blocker_id=? AND b.blocked_id=g.creator_id)
  ORDER BY g.game_date,g.start_time,g.id LIMIT 200`).bind(userId,today,userId,userId,userId,userId),
 db.prepare(`SELECT id,game_id,member_id,sponsor_participant_id,role,player_name,is_waitlisted,share_amount,pay_status,joined_at,kickoff_remind_opt_in,CASE WHEN ${trustedOrganizerAttendanceSQL('p')} THEN 1 ELSE 0 END organizer_auto_confirmed FROM friendly_game_participants p WHERE member_id=? OR sponsor_participant_id IN (SELECT id FROM friendly_game_participants WHERE member_id=?)`).bind(userId,userId),
 db.prepare(`SELECT game_id,sum(CASE WHEN ${confirmedAttendanceSQL('p')} THEN 1 ELSE 0 END) participants_count,sum(CASE WHEN is_waitlisted=0 THEN 1 ELSE 0 END) reserved_count,sum(CASE WHEN is_waitlisted=1 THEN 1 ELSE 0 END) waitlist_count FROM friendly_game_participants p GROUP BY game_id`),
 ]);
 const rosterRows=new Map(),gameIds=results[0].results.map(row=>row.id);
 for(let i=0;i<gameIds.length;i+=80){
  const ids=gameIds.slice(i,i+80),rows=await db.prepare('SELECT '+CONFIRMED_ROSTER_FIELDS+CONFIRMED_ROSTER_JOIN+' AND p.game_id IN ('+ids.map(()=>'?').join(',')+') ORDER BY p.game_id,p.player_name,p.id').bind(...ids).all();
  for(const row of await skillRollups(db,rows.results)){const list=rosterRows.get(row.game_id)??[];if(list.length<100)list.push(row);rosterRows.set(row.game_id,list);}
 }
 const sanitizedRosters=new Map(await Promise.all(gameIds.map(async id=>[id,await formatConfirmedRoster(rosterRows.get(id)??[],signingKey)])));
 const counts=new Map(results[2].results.map(r=>[r.game_id,r]));
 const games=await Promise.all(results[0].results.map(async row=>{const {venue_json,invite_code,...game}=row;const venue=JSON.parse(venue_json);try{venue.photos=typeof venue.photos==='string'?JSON.parse(venue.photos):venue.photos;}catch{venue.photos=[];}
  const count=counts.get(game.id),participants=results[1].results.filter(p=>p.game_id===game.id).map(p=>({...p,is_waitlisted:!!p.is_waitlisted,kickoff_remind_opt_in:!!p.kickoff_remind_opt_in,organizer_auto_confirmed:!!p.organizer_auto_confirmed}));
  return {...game,...(typeof invite_code==='string'&&invite_code?{invite_code}:{}),is_public:!!game.is_public,host_pays:!!game.host_pays,creation_payment_approved:!!game.creation_payment_approved,playground:game.playground_id?await presentVenueMedia(venue,db,bucket,mediaCache):null,participants,confirmed_roster:sanitizedRosters.get(game.id)??[],participants_count:count?.participants_count??0,reserved_count:count?.reserved_count??0,waitlist_count:count?.waitlist_count??0,rent_payments:[]};}));
 return {games,upcoming:games.flatMap(game=>game.participants.filter(p=>p.member_id===userId&&(p.pay_status==='approved'||p.organizer_auto_confirmed)).map(p=>({id:p.id,is_waitlisted:p.is_waitlisted,pay_status:p.pay_status,game})))};
}
