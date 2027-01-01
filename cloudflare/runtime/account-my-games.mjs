import {skillRollups} from './player-skill-ratings.mjs';
import {trustedOrganizerAttendanceSQL} from './security.mjs';
// Scope complete historical game list to the current authenticated account.
// Discovery's future cutoff and public-only limit must not affect own games.
export async function accountMyGames(db,session){
 const uid=session.account.id;
 const PAGE_SIZE=80; // D1 permits at most 100 bind parameters per query.
 const games=[];
 let after=null;
 const grouped=new Map(),groupRents=new Map();
 while(true){
 const page=await db.prepare(`SELECT g.id,g.creation_payment_approved,g.creator_id,g.creator_name,
 g.creator_username,g.creator_nickname,g.sport,g.title,g.description,g.area,g.location,g.game_date,
 g.start_time,g.max_players,g.min_players,g.duration_hours,g.share_price,g.host_pays,g.host_total,
 g.booking_total,g.pricing_version,g.skill_level,g.is_public,g.status,g.created_at,g.lat,g.lng,
 g.recurrence,g.source_game_id,g.result_a,g.result_b,g.completed_by,g.completed_at,g.playground_id,
 g.court_number,g.gender,g.min_age,g.max_age,
 CASE WHEN g.creator_id=? AND g.is_public=0 AND g.creation_payment_approved=1 AND g.status IN ('open','full') THEN g.invite_code ELSE NULL END invite_code,
 json_object('name',v.name,'country',v.country,'area',v.area,'governorate',v.governorate,
 'address',v.address,'lat',v.lat,'lng',v.lng,'location_link',v.location_link,'photos',v.photos,
 'cover_url',v.cover_url) venue_json
 FROM friendly_games g LEFT JOIN venues v ON v.id=g.playground_id
 WHERE (g.creator_id=? OR EXISTS(SELECT 1 FROM friendly_game_participants p WHERE p.game_id=g.id AND p.member_id=?))
 AND (? IS NULL OR g.id>?) ORDER BY g.id ASC LIMIT ?`).bind(uid,uid,uid,after,after,PAGE_SIZE).all();
 if(!page.results.length)break;
 games.push(...page.results);
 const ids=page.results.map(g=>g.id);
 // The selection is derived from authenticated ownership, never a request param.
 const placeholders=ids.map(()=>'?').join(',');
 const [participants,rents]=await db.batch([
  db.prepare(`SELECT id,game_id,member_id,sponsor_participant_id,role,player_name,is_waitlisted,share_amount,pay_status,joined_at,kickoff_remind_opt_in,CASE WHEN ${trustedOrganizerAttendanceSQL('p')} THEN 1 ELSE 0 END organizer_auto_confirmed
    FROM friendly_game_participants p WHERE game_id IN (${placeholders}) ORDER BY joined_at,id`).bind(...ids),
  db.prepare(`SELECT id,game_id,member_id,amount,pay_status,created_at
    FROM friendly_game_rent_payments WHERE game_id IN (${placeholders})
    AND (member_id=? OR game_id IN (SELECT id FROM friendly_games WHERE creator_id=?))
    ORDER BY created_at DESC`).bind(...ids,uid,uid)
 ]);
 const sportByGame=new Map(page.results.map(g=>[g.id,g.sport]));
 for(const row of await skillRollups(db,participants.results.map(p=>({...p,sport:sportByGame.get(p.game_id)})))){const arr=grouped.get(row.game_id)??[];arr.push({
  ...row,is_waitlisted:!!row.is_waitlisted,kickoff_remind_opt_in:!!row.kickoff_remind_opt_in,organizer_auto_confirmed:!!row.organizer_auto_confirmed
 });grouped.set(row.game_id,arr);}
 for(const row of rents.results){const arr=groupRents.get(row.game_id)??[];arr.push(row);groupRents.set(row.game_id,arr);}
 if(page.results.length<PAGE_SIZE)break;
 after=page.results.at(-1).id;
 }
 // Preserve the historical descending date/time/id order after keyset paging.
 const textDesc=(a,b)=>a===b?0:a==null?1:b==null?-1:a>b?-1:1;
 games.sort((a,b)=>textDesc(a.game_date,b.game_date)||textDesc(a.start_time,b.start_time)||textDesc(a.id,b.id));
 return {games:games.map(({venue_json,invite_code,...row})=>{
  let venue=JSON.parse(venue_json);
  if(typeof venue.photos==='string'){try{venue.photos=JSON.parse(venue.photos);}catch{venue.photos=[];}}
  const people=grouped.get(row.id)??[];
  return {...row,...(typeof invite_code==='string'&&invite_code?{invite_code}:{}),host_pays:!!row.host_pays,is_public:!!row.is_public,
   creation_payment_approved:!!row.creation_payment_approved,
   playground:row.playground_id?venue:null,participants:people,
   participants_count:people.filter(p=>!p.is_waitlisted&&(p.pay_status==='approved'||p.organizer_auto_confirmed)).length,
   reserved_count:people.filter(p=>!p.is_waitlisted).length,
   waitlist_count:people.filter(p=>p.is_waitlisted).length,rent_payments:groupRents.get(row.id)??[]};
 })};
}
