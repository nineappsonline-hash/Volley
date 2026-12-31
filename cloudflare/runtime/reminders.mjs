import {cairoStart} from './games.mjs';
const rows=async(db,sql,...args)=>(await db.prepare(sql).bind(...args).all()).results;
const day=ms=>new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Cairo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(ms));
const login="EXISTS(SELECT 1 FROM _playza_auth_users u JOIN profiles p ON p.id=u.id WHERE u.id=";
const allowed=" AND p.is_active=1 AND json_extract(u.record_json,'$.deleted_at') IS NULL AND (json_extract(u.record_json,'$.banned_until') IS NULL OR julianday(json_extract(u.record_json,'$.banned_until'))<=julianday('now')) AND coalesce(json_extract(u.record_json,'$.is_anonymous'),0)=0)";
const check=(db,sql,...args)=>db.prepare('INSERT OR REPLACE INTO playza_runtime_assert(id,ok) VALUES(1,('+sql+'))').bind(...args);
const matchBase="FROM friendly_game_participants x JOIN friendly_games g ON g.id=x.game_id WHERE x.kickoff_reminded_at IS NULL AND x.kickoff_remind_opt_in=1 AND x.is_waitlisted=0 AND x.pay_status='approved' AND g.creation_payment_approved=1 AND g.status IN('open','full') AND "+login+"x.member_id"+allowed;
const legacyBase="FROM session_bookings x JOIN training_sessions t ON t.id=x.session_id WHERE x.session_reminded_at IS NULL AND x.status IN('pending','confirmed') AND t.status='scheduled' AND "+login+"x.member_id"+allowed;
const trainingBase="FROM academy_training_booking_sessions x JOIN academy_training_bookings b ON b.id=x.booking_id JOIN academy_training_programs p ON p.id=b.program_id WHERE b.status='approved' AND NOT EXISTS(SELECT 1 FROM playza_native_training_reminders r WHERE r.booking_id=b.id AND r.session_date=x.session_date AND r.starts_at=x.starts_at) AND NOT EXISTS(SELECT 1 FROM academy_booking_checkins c WHERE c.booking_id=b.id AND c.session_date=x.session_date AND c.starts_at=x.starts_at AND c.is_present=1) AND "+login+"b.member_id"+allowed;
const upcoming=(date,time,now,low,high)=>{try{const delta=cairoStart(date,time)-now;return delta>low*60000&&delta<=high*60000}catch{return false}};
export async function generateReminders(db,now=Date.now()){
 const first=day(now),last=day(now+6*3600000),ts=new Date(now).toISOString();let reminders=0,skipped=0,conflicts=0;
 // Pre-filter the narrow Cairo wall-clock date/time interval in SQL so a large
 // set of same-day events outside the actual window cannot starve reminders.
 const local=ms=>{const p=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Cairo',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).formatToParts(new Date(ms)).map(x=>[x.type,x.value]));return p.year+'-'+p.month+'-'+p.day+' '+p.hour+':'+p.minute+':'+p.second;};
 const range=(d,t,lo,hi)=>[` AND ${d} BETWEEN ? AND ? AND (${d}||' '||substr(${t},1,5)) BETWEEN ? AND ? ORDER BY ${d},${t} LIMIT 500`,first,last,local(now+lo*60000).slice(0,16),local(now+hi*60000).slice(0,16)];
 const [mwhere,...margs]=range('g.game_date','g.start_time',30,90),[lwhere,...largs]=range('t.date','t.time',60,360),[twhere,...targs]=range('x.session_date','x.starts_at',60,360);
 const m=await rows(db,"SELECT x.id,x.member_id,g.id game_id,g.game_date date,g.start_time time,g.title,g.sport "+matchBase+mwhere,...margs);
 const legacy=await rows(db,"SELECT x.id,x.member_id,t.id session_id,t.date,t.time,t.location "+legacyBase+lwhere,...largs);
 const training=await rows(db,"SELECT b.id,x.session_date date,x.starts_at time,b.member_id,p.name "+trainingBase+twhere,...targs);
 const all=[...m.map(x=>({...x,kind:'match'})),...legacy.map(x=>({...x,kind:'legacy'})),...training.map(x=>({...x,kind:'training'}))];
 for(const x of all){
  if(!upcoming(x.date,x.time,now,x.kind==='match'?30:60,x.kind==='match'?90:360)){skipped++;continue}
  const commands=[],nid=crypto.randomUUID(),type=x.kind==='match'?'game_alert':'training_reminder';
  if(x.kind==='match'){
   commands.push(check(db,'SELECT count(*) '+matchBase+' AND x.id=? AND x.member_id=? AND g.id=? AND g.game_date=? AND g.start_time=?',x.id,x.member_id,x.game_id,x.date,x.time),db.prepare('UPDATE friendly_game_participants SET kickoff_reminded_at=? WHERE id=?').bind(ts,x.id));
  }else if(x.kind==='legacy'){
   commands.push(check(db,'SELECT count(*) '+legacyBase+' AND x.id=? AND x.member_id=? AND t.id=? AND t.date=? AND t.time=?',x.id,x.member_id,x.session_id,x.date,x.time),db.prepare('UPDATE session_bookings SET session_reminded_at=? WHERE id=?').bind(ts,x.id));
  }else{
   commands.push(check(db,'SELECT count(*) '+trainingBase+' AND b.id=? AND b.member_id=? AND x.session_date=? AND x.starts_at=?',x.id,x.member_id,x.date,x.time),db.prepare('INSERT INTO playza_native_training_reminders VALUES(?,?,?,?)').bind(x.id,x.date,x.time,ts));
  }
  const title=x.kind==='match'?'Upcoming '+x.sport+' game':'Training session reminder',body=x.kind==='match'?'Your game “'+x.title+'” starts soon.':'Your training session'+(x.name?' “'+x.name+'”':'')+' starts soon.',link=x.kind==='match'?'/games':x.kind==='legacy'?'/schedule':'/academy-bookings';
  commands.push(db.prepare('INSERT INTO notifications(id,recipient_id,type,title,body,link,is_read,created_at) VALUES(?,?,?,?,?,?,0,?)').bind(nid,x.member_id,type,title.slice(0,150),body.slice(0,500),link,ts));
  try{await db.batch(commands);const sent=await db.prepare('SELECT id FROM notifications WHERE id=?').bind(nid).first();if(sent)reminders++;else skipped++;}catch{conflicts++;}
 }
 return {reminders,skipped,conflicts,checked:all.length};
}
