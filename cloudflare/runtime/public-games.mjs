import {ApiError,uuid,confirmedAttendanceSQL} from './security.mjs';
import {cairoStart} from './games.mjs';
import {confirmedRoster} from './game-rosters.mjs';
import {presentVenueMedia} from './public-media.mjs';

const ACTIVE=['volleyball','beach volleyball','basketball','tennis','padel'];
const ACTIVE_SQL="lower(g.sport) IN ('volleyball','beach volleyball','basketball','tennis','padel')";
const PUBLISHED='g.is_public=1 AND g.creation_payment_approved=1 AND '+ACTIVE_SQL;
const FIELDS='g.id,g.title,g.description,g.sport,g.area,g.location,g.game_date,g.start_time,g.max_players,g.min_players,g.status,g.skill_level,g.gender,g.share_price,g.host_pays,g.host_total,g.booking_total,g.creator_name,g.duration_hours,g.min_age,g.max_age';
const VENUE=`json_object('id',v.id,'name',v.name,'area',v.area,'governorate',v.governorate,'address',v.address,'country',v.country,'location_link',v.location_link,'cover_url',v.cover_url,'photos',v.photos,'_public_media',CASE WHEN v.approval_status='approved' AND (v.academy_id IS NULL OR EXISTS(SELECT 1 FROM academies a WHERE a.id=v.academy_id AND a.is_public=1)) THEN 1 ELSE 0 END)`;
const JOINED=`(SELECT count(*) FROM friendly_game_participants p WHERE p.game_id=g.id AND ${confirmedAttendanceSQL('p')})`;
const BASE=`SELECT ${FIELDS},CASE WHEN v.id IS NULL THEN NULL ELSE ${VENUE} END venue_json,${JOINED} joined FROM friendly_games g LEFT JOIN venues v ON v.id=g.playground_id`;
const todayCairo=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Cairo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
async function gameJson(row,db,bucket,cache){
 if(!row)return null;const {venue_json,...game}=row,venue=venue_json?JSON.parse(venue_json):null;
 if(venue&&typeof venue.photos==='string'){try{venue.photos=JSON.parse(venue.photos);}catch{venue.photos=[];}}
 return {...game,host_pays:!!game.host_pays,playground:venue?await presentVenueMedia(venue,db,bucket,cache):null,joined:Number(game.joined??0)};
}
function isFuture(game){try{return cairoStart(game.game_date,game.start_time)>Date.now()&&['open','full'].includes(game.status);}catch{return false;}}
function limit(input,max=100){return Number.isInteger(input)&&input>0?Math.min(input,max):max;}
function sportFilter(sport){return typeof sport==='string'&&ACTIVE.includes(sport.toLowerCase().trim())?sport.toLowerCase().trim():null;}

export async function publicGamesQuery(db,input,signingKey,bucket,ratingsEnabled=true){
 const mediaCache=new Map();
 if(input.action==='detail'||input.action==='roster'){
  if(!uuid(input.gameId))throw new ApiError(400,'INVALID_GAME');
  if(input.action==='detail'){
   const row=await db.prepare(BASE+' WHERE g.id=? AND '+PUBLISHED+' LIMIT 1').bind(input.gameId).first();
   return {game:await gameJson(row,db,bucket,mediaCache)};
  }
  const row=await db.prepare('SELECT g.id FROM friendly_games g WHERE g.id=? AND '+PUBLISHED+' LIMIT 1').bind(input.gameId).first();
  return {participants:row?await confirmedRoster(db,row.id,signingKey,ratingsEnabled):[]};
 }
 if(input.action==='invite'){
  const code=typeof input.code==='string'?input.code.trim().toUpperCase():'';
  if(!code||code.length>100)return {game:null};
  // An exact valid invite allows the invited roster only. Do not expose
  // invite codes, private account identities or payment information.
  const row=await db.prepare(BASE.replace('SELECT ','SELECT g.is_public,g.lat,g.lng,')+" WHERE upper(g.invite_code)=? AND g.status<>'cancelled' AND g.creation_payment_approved=1 AND "+ACTIVE_SQL+' LIMIT 1').bind(code).first();
  if(!row)return {game:null};
  const game=await gameJson(row,db,bucket,mediaCache),{playground,...fields}=game;
  return {game:{...fields,is_public:!!row.is_public,governorate:playground?.governorate??null,location_link:playground?.location_link??null,cover_url:playground?.cover_url??null,photos:playground?.photos??null,
   map_label:[playground?.name,playground?.area??game.area,playground?.governorate].filter(Boolean).join(', ')||game.location||game.area||game.title,
   participants:await confirmedRoster(db,game.id,signingKey,ratingsEnabled)}};
 }
 if(input.action==='ids'){
  const after=typeof input.after==='string'?input.after:'';
  if(after&&!uuid(after))throw new ApiError(400,'INVALID_CURSOR');
  const rows=await db.prepare("SELECT g.id FROM friendly_games g WHERE "+PUBLISHED+" AND g.status<>'cancelled' AND g.id>? ORDER BY g.id LIMIT 1000").bind(after).all();
  return {ids:rows.results.map(row=>row.id)};
 }
 if(input.action==='sports'){
  const rows=await db.prepare("SELECT DISTINCT g.sport FROM friendly_games g WHERE "+PUBLISHED+" AND g.status IN ('open','full') AND g.game_date>=? ORDER BY g.sport LIMIT 1000").bind(todayCairo()).all();
  return {sports:rows.results.map(r=>r.sport)};
 }
 if(input.action==='tournaments'||input.action==='tournament-sports'){
  const sport=input.sport===undefined?null:sportFilter(input.sport);
  if(input.sport!==undefined&&!sport)return {tournaments:[]};
  const where="(t.academy_id IS NULL OR a.is_public=1) AND lower(s.name) IN ('volleyball','beach volleyball','basketball','tennis','padel')"+(sport?' AND lower(s.name)=?':'');
  const from=' FROM tournaments t LEFT JOIN academies a ON a.id=t.academy_id JOIN sports s ON s.id=t.sport_id LEFT JOIN venues v ON v.id=t.venue_id WHERE '+where;
  if(input.action==='tournament-sports'){
   const rows=await db.prepare('SELECT DISTINCT s.name sport'+from+' ORDER BY s.name LIMIT 1000').bind(...(sport?[sport]:[])).all();
   return {sports:rows.results.map(r=>r.sport)};
  }
  const rows=await db.prepare(`SELECT t.id,t.name,t.description,t.prize,t.start_date,t.end_date,t.start_time,t.end_time,t.participant_fee,t.max_participants,
   t.status,s.name sport,(SELECT count(*) FROM tournament_participants p WHERE p.tournament_id=t.id) participant_count,
   CASE WHEN a.id IS NULL THEN NULL ELSE json_object('name',a.name,'slug',a.slug,'area',a.area,'governorate',a.governorate) END academy_json,
   CASE WHEN v.id IS NULL THEN NULL ELSE json_object('name',v.name,'area',v.area,'governorate',v.governorate) END venue_json`+from+' ORDER BY t.start_date DESC,t.id LIMIT 100').bind(...(sport?[sport]:[])).all();
  return {tournaments:rows.results.map(({academy_json,venue_json,...row})=>({...row,academy:academy_json?JSON.parse(academy_json):null,venue:venue_json?JSON.parse(venue_json):null}))};
 }
 if(input.action==='list'||input.action==='recent'){
  const sport=input.sport===undefined?null:sportFilter(input.sport);
  if(input.sport!==undefined&&!sport)return {games:[]};
  const recent=input.action==='recent';
  const query=BASE+' WHERE '+PUBLISHED+(recent?" AND g.status<>'cancelled' AND g.game_date<=?":" AND g.status IN ('open','full') AND g.game_date>=?")+(sport?' AND lower(g.sport)=?':'')+' ORDER BY g.game_date '+(recent?'DESC':'ASC')+',g.start_time '+(recent?'DESC':'ASC')+',g.id LIMIT ?';
  const rows=await db.prepare(query).bind(todayCairo(),...(sport?[sport]:[]),recent?150:Math.min(100,limit(input.limit))).all();
  const games=(await Promise.all(rows.results.map(row=>gameJson(row,db,bucket,mediaCache)))).filter(g=>recent?!isFuture(g):isFuture(g));
  return {games:games.slice(0,limit(input.limit,recent?30:100))};
 }
 throw new ApiError(400,'INVALID_PUBLIC_GAME_QUERY');
}
