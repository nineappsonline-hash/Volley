"use client";
import {useEffect,useRef,useState} from "react";

import { useI18n } from "@/lib/i18n";
import { useCloudflareApplication, applicationRequest } from "@/lib/cloudflare/application-client";
import { useQuery } from "@tanstack/react-query";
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

export function JanuaryRewardBanner({ar}:{ar:boolean}){
 const card=useRef<HTMLDivElement>(null);
 const [entered,setEntered]=useState(false);
 useEffect(()=>{
  const node=card.current;if(!node)return;
  if(!("IntersectionObserver" in window))return;
  const observer=new IntersectionObserver(entries=>{
   if(entries.some(entry=>entry.isIntersecting)){setEntered(true);observer.disconnect();}
  },{threshold:0.15});
  observer.observe(node);return()=>observer.disconnect();
 },[]);
 return <div className={styles.prize} dir={ar?"rtl":"ltr"} ref={card} data-entered={entered}>
  <div className={styles.prizeGraphic} aria-hidden="true"><i/><i/><i/></div>
  <div className={styles.prizeText}>
   <strong className={styles.prizeHeadline}>
    <span className={styles.prizeLead}>{ar?"اكسب تيشيرت":"WIN A PLAYZA"}</span>
    <span className={styles.prizeHero} dir="ltr">{ar?"PLAYZA":"T-SHIRT"}</span>
   </strong>
   <p className={styles.prizeTop}>{ar?<>لكل لاعب من <b>التوب 3</b></>:<>For each of January’s <b>TOP 3</b></>}</p>
   <span className={styles.prizeStart}>{ar?"الجوائز تبدأ يناير 2027":"Rewards start January 2027"}</span>
  </div>
  <div className={styles.prizeArt} aria-hidden="true">
   <span className={styles.prizeNumber} dir="ltr">03</span>
   <span className={styles.prizeOrbit}/>
   <img src="/images/shop/playza-jan-reward-shirt.webp" alt="" width={416} height={540} decoding="async" loading="lazy"/>
  </div>
 </div>;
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
    <div className={styles.panelHead}><div><span className={styles.label}>{ar?"أبطال الشهر اللي فات":"Last month’s champions"}</span><h3>{monthName(previous.month,ar)}</h3></div></div>
    <Podium board={previous} ar={ar}/>
    {previous.month==="2026-12"&&januaryChallenge&&<p className={styles.honorOnly}>{ar?"ديسمبر للتكريم فقط. الجوائز تبدأ في يناير.":"December is honorary. Rewards start in January."}</p>}
   </article>
   <article className={styles.current}>
    <div className={styles.panelHead}><div><h3>{monthName(current.month,ar)}</h3></div><div className={styles.countdown}><b>{daysRemaining}</b><span>{ar?"يوم متبقي":daysRemaining===1?"day left":"days left"}</span></div></div>
    {januaryChallenge&&<JanuaryRewardBanner ar={ar}/>}
    <Leaderboard board={current} ar={ar}/>
    {januaryChallenge&&<p className={styles.tie}>{ar?"في حالة التعادل، الإدارة تحدد الفائزين بعد المراجعة.":"Ties are reviewed by the admin before awarding prizes."}</p>}
   </article>
  </div>
  <p className={styles.note}>{ar?"الترتيب بيحسب المشاركات المؤكدة بعد انتهاء الماتشات العامة، مش تسجيل حضور فعلي.":"Rankings count confirmed entries after public matches end, not physical check-ins."}</p>
 </section>;
}
