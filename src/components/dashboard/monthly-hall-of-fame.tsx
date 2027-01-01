"use client";

import { useI18n } from "@/lib/i18n";
import { useCloudflareApplication, applicationRequest } from "@/lib/cloudflare/application-client";
import { useQuery } from "@tanstack/react-query";
import { Shirt } from "lucide-react";
import { ProfileAvatar } from "@/components/shared/profile-avatar";
import styles from "./monthly-hall-of-fame.module.css";

type Leader={rank:number;name:string;matches:number;avatar_url:string|null;avatar_id:string|null};
type Board={month:string;leaders:Leader[]};
type Hall={previous:Board;current:Board;daysRemaining:number};
const monthName=(month:string,ar:boolean)=>new Intl.DateTimeFormat(ar?"ar-EG":"en-US",{month:"long",year:"numeric",timeZone:"UTC"}).format(new Date(month+"-01T12:00:00Z"));

function PlayerFace({player,large=false}:{player:Leader;large?:boolean}){
 return <ProfileAvatar name={player.name} url={player.avatar_url} avatarId={player.avatar_id} className={large?styles.portrait:styles.avatar} fallbackClassName={styles.avatarFallback}/>;
}
function MatchCount({count,ar}:{count:number;ar:boolean}){
 return <span className={styles.count}><strong>{count}</strong><small>{ar?"ماتش":count===1?"match":"matches"}</small></span>;
}
function Podium({board,ar}:{board:Board;ar:boolean}){
 if(!board.leaders.length)return <p className={styles.empty}>{ar?"مفيش مشاركات مؤهلة الشهر ده.":"No eligible matches this month."}</p>;
 const clearWinner=board.leaders[1]?.rank!==1;
 return <ol className={styles.podium} data-sole-winner={clearWinner} aria-label={ar?"أبطال الشهر":"Monthly champions"}>
  {board.leaders.map((p,i)=><li className={styles.podiumPlace} data-slot={i+1} data-rank={p.rank} key={i}>
   <div className={styles.person}>
    <div className={styles.portraitRing}><PlayerFace player={p} large/></div>
    <strong className={styles.personName} dir="auto">{p.name}</strong>
    <MatchCount count={p.matches} ar={ar}/>
   </div>
   <div className={styles.plinth}><span dir="ltr" aria-label={(ar?"المركز ":"Rank ")+p.rank}>{String(p.rank).padStart(2,"0")}</span></div>
  </li>)}
 </ol>;
}
function Leaderboard({board,ar}:{board:Board;ar:boolean}){
 if(!board.leaders.length)return <p className={styles.empty}>{ar?"الترتيب هيظهر بعد أول ماتش مؤكد يخلص.":"The leaderboard starts after the first confirmed match ends."}</p>;
 return <ol className={styles.leaderboard} aria-label={ar?"ترتيب الشهر الحالي":"Current month rankings"}>
  {board.leaders.map((p,i)=><li className={styles.row} data-rank={p.rank} key={i}>
   <span className={styles.rank} dir="ltr" aria-label={(ar?"المركز ":"Rank ")+p.rank}>{String(p.rank).padStart(2,"0")}</span>
   <PlayerFace player={p}/>
   <span className={styles.rowName} dir="auto">{p.name}</span>
   <MatchCount count={p.matches} ar={ar}/>
  </li>)}
 </ol>;
}

export function MonthlyHallOfFame(){
 const native=useCloudflareApplication(),{lang}=useI18n(),ar=lang==="ar";
 const query=useQuery({queryKey:["monthly-hall-of-fame"],queryFn:()=>applicationRequest<Hall>("/api/cloudflare/catalog/monthly-leaders"),enabled:native,staleTime:60000,refetchInterval:60000,refetchOnWindowFocus:true,retry:1});
 if(!native||!query.data)return null;
 const {previous,current,daysRemaining}=query.data;
 const januaryChallenge=current.month==="2027-01";
 return <section className={styles.section} dir={ar?"rtl":"ltr"} aria-labelledby="playza-hall-title">
  <header className={styles.heading}>
   <h2 id="playza-hall-title">{ar?<><span className={styles.accent}>أبطال</span> Playza</>:<>Hall of <span className={styles.accent}>Fame</span></>}</h2>
   <p>{ar?"أكتر اللاعبين مشاركة في الماتشات":"Most active players"}</p>
  </header>
  <div className={styles.boards}>
   <article className={styles.champions}>
    <div className={styles.panelHead}><div><span className={styles.label}>{ar?"أبطال الشهر اللي فات":"Last month’s champions"}</span><h3>{monthName(previous.month,ar)}</h3></div><span className={styles.trophy} aria-hidden="true"><svg viewBox="0 0 28 28" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M9 4h10v7a5 5 0 0 1-10 0V4Zm0 2H4v2a5 5 0 0 0 5 5m10-7h5v2a5 5 0 0 1-5 5M14 16v6m-5 2h10m-8-2h6"/></svg></span></div>
    <Podium board={previous} ar={ar}/>
    {previous.month==="2026-12"&&januaryChallenge&&<p className={styles.honorOnly}>{ar?"ديسمبر للتكريم فقط. الجوائز تبدأ في يناير.":"December is honorary. Rewards start in January."}</p>}
   </article>
   <article className={styles.current}>
    <div className={styles.panelHead}><div><span className={styles.label}><i className={styles.liveDot} aria-hidden="true"/>{ar?"الترتيب الحالي":"Live leaderboard"}</span><h3>{monthName(current.month,ar)}</h3></div><div className={styles.countdown}><b>{daysRemaining}</b><span>{ar?"يوم متبقي":daysRemaining===1?"day left":"days left"}</span></div></div>
    {januaryChallenge&&<div className={styles.prize}><span className={styles.prizeIcon}><Shirt strokeWidth={1.65} aria-hidden="true"/></span><div><strong>{ar?"تيشيرت Playza لأفضل 3 لاعبين":"Playza T-shirt for each of the Top 3"}</strong><span>{ar?"الجوائز بداية من يناير 2027":"Rewards start January 2027"}</span></div></div>}
    <Leaderboard board={current} ar={ar}/>
    {januaryChallenge&&<p className={styles.tie}>{ar?"في حالة التعادل، الإدارة تحدد الفائزين بعد المراجعة.":"Ties are reviewed by the admin before awarding prizes."}</p>}
   </article>
  </div>
  <p className={styles.note}>{ar?"الترتيب بيحسب المشاركات المؤكدة بعد انتهاء الماتشات العامة، مش تسجيل حضور فعلي.":"Rankings count confirmed entries after public matches end, not physical check-ins."}</p>
 </section>;
}
