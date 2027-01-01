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
export function MonthlyHallOfFame(){
 const native=useCloudflareApplication(),{lang}=useI18n(),ar=lang==="ar";
 const query=useQuery({queryKey:["monthly-hall-of-fame"],queryFn:()=>applicationRequest<Hall>("/api/cloudflare/catalog/monthly-leaders"),enabled:native,staleTime:60000,refetchInterval:60000,refetchOnWindowFocus:true,retry:1});
 if(!native||!query.data)return null;
 const {previous,current,daysRemaining}=query.data;
 const januaryChallenge=current.month==="2027-01";
 const qty=(n:number)=>ar?n===1?"ماتش واحد":n===2?"ماتشين":n>=3&&n<=10?n+" ماتشات":n+" ماتش":n+" "+(n===1?"match":"matches");
 const list=(board:Board,champions:boolean)=><ol className={styles.list} aria-label={ar?"ترتيب اللاعبين":"Player rankings"}>{board.leaders.map((p,i)=><li className={styles.entry} key={i} data-first={p.rank===1}>
   <span className={styles.rank} aria-label={(ar?"المركز ":"Rank ")+p.rank}>{String(p.rank).padStart(2,"0")}</span>
   <ProfileAvatar name={p.name} url={p.avatar_url} avatarId={p.avatar_id} className={styles.avatar} fallbackClassName={styles.avatarFallback}/>
   <span className={styles.name} dir="auto">{p.name}</span>
   <span className={styles.score}><strong>{p.matches}</strong><small>{ar?"ماتش":"matches"}</small><span className="sr-only">{qty(p.matches)}</span></span>
  </li>)}{!board.leaders.length&&<li className={styles.empty}>{champions?(ar?"مفيش مشاركات مؤهلة الشهر ده.":"No eligible appearances this month."):(ar?"السباق لسه في أوله. أول ماتش مؤكد يخلص هيظهر هنا.":"The race is on. Leaders appear after the first confirmed match ends.")}</li>}</ol>;
 return <section className={styles.shell} dir={ar?"rtl":"ltr"} aria-labelledby="playza-hall-title">
  <div className={styles.heading}><div><span className={styles.kicker}>PLAYZA / HALL OF FAME</span><h2 id="playza-hall-title">{ar?"أبطال Playza":"Hall of Fame"}</h2><p>{ar?"كل ماتش بيفرق. خلّي اسمك في الصدارة.":"Every match counts. Make your mark."}</p></div><span className={styles.emblem} aria-hidden="true">✦</span></div>
  <div className={styles.boards}>
   <article className={styles.previous}><div className={styles.boardHead}><div><span className={styles.label}>{ar?"أبطال الشهر اللي فات":"LAST MONTH’S CHAMPIONS"}</span><h3>{monthName(previous.month,ar)}</h3></div><span className={styles.medal}>TOP 3</span></div>{list(previous,true)}{previous.month==="2026-12"&&januaryChallenge&&<p className={styles.honorOnly}>{ar?"ديسمبر للتكريم فقط · الجوائز تبدأ من يناير":"December is honorary only · rewards start in January"}</p>}</article>
   <article className={styles.current}><div className={styles.boardHead}><div><span className={styles.live}><i aria-hidden="true"/>{ar?"السباق الحالي":"LIVE LEADERBOARD"}</span><h3>{monthName(current.month,ar)}</h3></div><span className={styles.days}><b>{daysRemaining}</b><small>{ar?"يوم متبقي":"days left"}</small></span></div>{januaryChallenge&&<div className={styles.prize}><div className={styles.prizeIcon}><Shirt aria-hidden="true" strokeWidth={1.5}/></div><div><span className={styles.prizeKicker}>{ar?"تحدي يناير 2027 · أول شهر للجوائز":"JANUARY 2027 CHALLENGE · REWARDS START HERE"}</span><strong>{ar?"تيشيرت Playza لكل لاعب من التوب 3":"A Playza T-shirt for each of January’s Top 3"}</strong><p>{ar?"شارك في أكبر عدد من الماتشات المؤكدة. في حالة التعادل، الإدارة تحدد الفائزين بعد المراجعة.":"Join as many confirmed matches as you can. Ties are reviewed by the admin before awarding prizes."}</p></div></div>}{list(current,false)}</article>
  </div><p className={styles.note}>{ar?"الترتيب حسب المشاركات المؤكدة في الماتشات العامة اللي انتهت، مش بالحضور المسجل فعليًا.":"Ranked by confirmed participation in ended public matches, not physical check-ins."}</p>
 </section>;
}
