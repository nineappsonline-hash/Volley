import {confirmedAttendanceSQL,TRUSTED_ACCOUNT_ID,TRUSTED_ACCOUNT_EMAIL} from './security.mjs';
import {endOfGame} from './player-skill-ratings.mjs';
import {rosterAvatar} from './avatars.mjs';
import {presentVenueMedia,presentAcademyMedia} from './public-media.mjs';
// Read-only public catalog. Never return owner contact details, private tokens,
// pending venues or unpublished academies in a browser-facing response.
export async function publicCatalog(db,view,bucket,signingKey) {
 if(view==='monthly-leaders')return monthlyLeaders(db,signingKey);
 const mediaCache=new Map();
 const sql={
  academies:"SELECT id,name,description,country,governorate,area,lat,lng,cover_url,logo_url,slug FROM academies WHERE is_public=1 ORDER BY name,id LIMIT 500",
  'court-sports':"SELECT min(id) id,name FROM sports WHERE lower(name) IN ('volleyball','beach volleyball','basketball','padel','tennis') GROUP BY name ORDER BY name LIMIT 50",
  sports:"SELECT id,academy_id,name,created_at FROM sports WHERE academy_id IN (SELECT id FROM academies WHERE is_public=1) ORDER BY name,id LIMIT 1000",
  'public-sports':"SELECT academy_id,name FROM sports WHERE academy_id IN (SELECT id FROM academies WHERE is_public=1) AND lower(name) IN ('volleyball','beach volleyball','basketball','padel','tennis') ORDER BY academy_id,name LIMIT 1000",
  'sport-settings':"SELECT sport,min_players FROM sport_settings ORDER BY sport LIMIT 50",
  venues:"SELECT v.id,v.academy_id,v.name,v.address,v.capacity,v.sport_id,v.school_name,v.rental_cost,v.rental_hours,v.lat,v.lng,v.country,v.governorate,v.area,v.unavailable_slots,v.court_count,v.location_link,v.working_hours,v.photos,v.cover_url,v.approval_status,v.blocked_dates,v.court_availability,s.id sport_key,s.name sport_name FROM venues v LEFT JOIN sports s ON s.id=v.sport_id WHERE v.approval_status='approved' AND (v.academy_id IS NULL OR v.academy_id IN (SELECT id FROM academies WHERE is_public=1)) ORDER BY v.name,v.id LIMIT 500"
 }[view];
 if(!sql)return null;
 const result=await db.prepare(sql).all();
 return {rows:await Promise.all(result.results.map(async row=> {
  if(view==='academies')return presentAcademyMedia(row,db,bucket,mediaCache);
  if(view!=='venues')return row;
  for(const key of ['photos','working_hours','unavailable_slots','blocked_dates','court_availability']){
   if(typeof row[key]==='string'){try{row[key]=JSON.parse(row[key]);}catch{row[key]=[];}}
  }
  const {sport_key,sport_name,...venue}=row;
  return presentVenueMedia({...venue,sport:sport_key&&sport_name?{id:sport_key,name:sport_name}:null},db,bucket,mediaCache);
 }))};
}

/** Two Cairo calendar months. Public approved match rosters are the source of
 * confirmed participation; there is no physical check-in for friendly games.
 * No private games, children, hidden profiles, guests or personal contact data.
 * A tie shares rank; stable name/id ordering selects exactly three entries.
 */
export async function monthlyLeaders(db,signingKey,now=Date.now()){
 const fmt=new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Cairo',year:'numeric',month:'2-digit',day:'2-digit'});
 const today=fmt.format(now),current=today.slice(0,7);
 const [year,month]=current.split('-').map(Number);
 const previous=new Date(Date.UTC(year,month-2,1)).toISOString().slice(0,7);
 const next=new Date(Date.UTC(year,month,1)).toISOString().slice(0,7);
 const daysInMonth=new Date(Date.UTC(year,month,0)).getUTCDate();
 const {results}=await db.prepare(`SELECT g.id game_id,g.game_date,g.start_time,g.duration_hours,p.id,p.member_id,
  coalesce(nullif(trim(pr.nickname),''),nullif(trim(p.player_name),''),nullif(trim(pr.name),'')) name,pr.avatar_url,pr.avatar_id
  FROM friendly_games g JOIN friendly_game_participants p ON p.game_id=g.id
  JOIN profiles pr ON pr.id=p.member_id JOIN _playza_auth_users u ON u.id=p.member_id
  WHERE g.game_date>=? AND g.game_date<? AND g.is_public=1 AND g.creation_payment_approved=1
  AND g.status IN ('open','full','completed') AND lower(g.sport) IN ('volleyball','beach volleyball','basketball','tennis','padel')
  AND p.member_id<>? AND lower(coalesce(pr.email,''))<>? AND lower(coalesce(json_extract(u.record_json,'$.email'),''))<>?
  AND pr.community_visible=1 AND pr.guardian_id IS NULL AND pr.role='member'
  AND json_extract(u.record_json,'$.deleted_at') IS NULL AND coalesce(json_extract(u.record_json,'$.is_anonymous'),0)=0
  AND (json_extract(u.record_json,'$.banned_until') IS NULL OR julianday(json_extract(u.record_json,'$.banned_until'))<=julianday('now'))
  AND p.sponsor_participant_id IS NULL AND ${confirmedAttendanceSQL('p')}
  AND NOT EXISTS(SELECT 1 FROM playza_wallet_refunds r WHERE r.participant_id=p.id)
  AND NOT EXISTS(SELECT 1 FROM game_waitlist_refund_records r WHERE r.participant_id=p.id)
  AND NOT EXISTS(SELECT 1 FROM playza_wallet_cancellation_requests r WHERE r.participant_id=p.id AND r.status IN ('pending','approved','completed'))
  ORDER BY g.game_date,g.start_time,g.id,p.id`).bind(previous+'-01',next+'-01',TRUSTED_ACCOUNT_ID,TRUSTED_ACCOUNT_EMAIL,TRUSTED_ACCOUNT_EMAIL).all();
 const groups=new Map([[previous,new Map()],[current,new Map()]]);
 for(const row of results){
  if(!row.name)continue;
  try{if(endOfGame(row)>now)continue;}catch{continue;}
  const group=groups.get(row.game_date.slice(0,7));if(!group)continue;
  const saved=group.get(row.member_id);
  if(saved){saved.games.add(row.game_id);saved.row=row;}
  else group.set(row.member_id,{row,games:new Set([row.game_id])});
 }
 const board=async monthKey=>{
  const sorted=[...groups.get(monthKey).values()].sort((a,b)=>b.games.size-a.games.size||a.row.name.localeCompare(b.row.name)||a.row.member_id.localeCompare(b.row.member_id));
  let lastScore=-1,rank=0;
  const leaders=await Promise.all(sorted.slice(0,3).map(async (x,i)=>{
   if(x.games.size!==lastScore){rank=i+1;lastScore=x.games.size;}
   const place=rank;
   return {rank:place,name:x.row.name.slice(0,100),matches:x.games.size,...await rosterAvatar(x.row,signingKey)};
  }));
  return {month:monthKey,leaders};
 };
 return {previous:await board(previous),current:await board(current),daysRemaining:daysInMonth-Number(today.slice(8,10))+1};
}
