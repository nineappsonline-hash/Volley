"use client";

import { useEffect,useState } from "react";
import Link from "next/link";
import { Star, RefreshCw } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { applicationRequest,useCloudflareApplication } from "@/lib/cloudflare/application-client";
import { Button } from "@/components/ui/button";
import { Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription } from "@/components/ui/dialog";
import { toast } from "sonner";
import { useQueryClient } from "@tanstack/react-query";

// Temporarily paused on both UI and runtime. Re-enable alongside the Worker feature binding.
const PLAYER_SKILL_RATINGS_ENABLED=false;
export type SkillRating={level:number;count:number};
export const SKILL_LEVELS=["Beginner","Intermediate","Upper intermediate","Advanced","Professional"] as const;
const levelName=(level:number)=>SKILL_LEVELS[level-1]??"—";
const API="/api/cloudflare/account/";
const send=(path:string,body:unknown)=>applicationRequest(API+path,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
type Player={participantId:string;name:string;previousLevel:number|null;canChange:boolean};
type RatingList={photoEligible:boolean;gameTitle:string;players:Player[]};
type MatchTime={status:string;game_date:string;start_time:string;duration_hours?:number|null};

export function mayRateMatch(game:MatchTime){
 if(!["open","full","completed"].includes(game.status)||typeof game.duration_hours!=="number"||game.duration_hours<=0||game.duration_hours>24)return false;
 try{
  const local=game.game_date+"T"+(game.start_time.length===5?game.start_time+":00":game.start_time.slice(0,8)),utc=Date.parse(local+"Z");
  const fmt=new Intl.DateTimeFormat("en-CA",{timeZone:"Africa/Cairo",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23"});
  const times=[2,3].map(offset=>utc-offset*3600000).filter(t=>{
   const p=(name:string)=>fmt.formatToParts(t).find(x=>x.type===name)?.value;
   return p("year")+"-"+p("month")+"-"+p("day")+"T"+p("hour")+":"+p("minute")+":"+p("second")===local;
  });
  return times.length>0&&Date.now()>=Math.max(...times)+Math.round(game.duration_hours*3600000);
 }catch{return false;}
}

export function SkillRatingBadge({rating,guest=false,premium=false}:{rating?:SkillRating|null;guest?:boolean;premium?:boolean}){
 const {lang}=useI18n(),ar=lang==="ar";
 if(!PLAYER_SKILL_RATINGS_ENABLED||guest||rating===undefined)return null;
 if(!rating||rating.count<1||rating.level<1||rating.level>5)return <span className={premium?"block text-[10px] text-white/70":"block text-[10px] text-muted-foreground"}>{ar?"بدون تقييم":"Not rated yet"}</span>;
 return <span className={"flex min-w-0 flex-wrap items-center gap-x-1 text-[10px] leading-tight "+(premium?"text-white":"text-foreground")} title={levelName(rating.level)+" · "+rating.count+(ar?" تقييم":" assessments")}>
  <span dir="ltr" className="inline-flex shrink-0 items-center gap-px" aria-label={rating.level+" / 5"}>{SKILL_LEVELS.map((_,i)=><Star key={i} className={"h-2.5 w-2.5 "+(i<rating.level?"fill-amber-400 text-amber-400":"text-current opacity-45")} aria-hidden="true"/>)}</span>
  <span dir="ltr" className="font-semibold">{levelName(rating.level)}</span><span className="opacity-70">({rating.count})</span>
 </span>;
}
function ratingError(error:unknown,ar:boolean){
 const code=(error as {code?:string})?.code;
 const labels:Record<string,[string,string]>={PERSONAL_PHOTO_REQUIRED:["لازم ترفع صورتك الشخصية وتأكد إنها صورتك.","Upload your real profile photo and confirm it is yours."],RATING_GAME_NOT_ENDED:["التقييم متاح بعد انتهاء الماتش.","Ratings open after the match ends."],RATING_GAME_NOT_ELIGIBLE:["التقييم متاح للمشاركين المؤكدين بس.","Only confirmed participants can rate."],RATING_REQUIRES_NEW_MATCH:["تقدر تغير تقييمك بعد ماتش تاني مع نفس اللاعب.","You can change this rating after another match with this player."],RATING_PLAYER_NOT_ELIGIBLE:["اللاعب مش متاح للتقييم.","This player is not eligible."],RATING_CHANGED:["حدّث القائمة وحاول تاني.","Refresh the list and try again."]};
 return labels[code??""]?.[ar?0:1]??(ar?"لم يتم حفظ التقييم. حاول تاني.":"Unable to save the rating. Try again.");
}
export function RateMatchPlayers({game,gameId,confirmed=false,publicDetails=false}:{game:MatchTime;gameId:string;confirmed?:boolean;publicDetails?:boolean}){
 const {lang}=useI18n(),ar=lang==="ar",native=useCloudflareApplication(),client=useQueryClient();
 const [open,setOpen]=useState(false),[data,setData]=useState<RatingList|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(""),[checked,setChecked]=useState(false),[selected,setSelected]=useState<Record<string,number>>({}),[saving,setSaving]=useState<string|null>(null);
 const ended=mayRateMatch(game);
 const apply=(d:RatingList)=>{setData(d);setSelected(Object.fromEntries(d.players.filter(p=>p.previousLevel!==null).map(p=>[p.participantId,p.previousLevel as number])));};
 const load=async()=>{setBusy(true);setError("");try{const d=await send("player-skill-ratings",{action:"list",gameId}) as RatingList;apply(d);}catch(e){setError(ratingError(e,ar));}finally{setBusy(false);}};
 useEffect(()=>{if(!PLAYER_SKILL_RATINGS_ENABLED||!native||!publicDetails||!ended)return;let active=true;void send("player-skill-ratings",{action:"list",gameId}).then(d=>{if(active)setData(d as RatingList);}).catch(()=>{});return()=>{active=false;};},[native,publicDetails,ended,gameId]);
 if(!PLAYER_SKILL_RATINGS_ENABLED||!native||!ended||(!confirmed&&!data))return null;
 const submit=async(p:Player)=>{
  const level=selected[p.participantId];
  if(!checked||!data?.photoEligible||!level||level===p.previousLevel||!p.canChange||saving)return;
  setSaving(p.participantId);setError("");
  try{
   await send("player-skill-ratings",{action:"rate",gameId,targetParticipantId:p.participantId,level,personalPhoto:true});
   const d=await send("player-skill-ratings",{action:"list",gameId}) as RatingList;
   setData(d);setSelected(values=>{const next:Record<string,number>={};for(const row of d.players){const value=row.participantId===p.participantId?row.previousLevel:(values[row.participantId]??row.previousLevel);if(value!==null)next[row.participantId]=value;}return next;});
   void client.invalidateQueries();toast.success(ar?"تم حفظ تقييمك بشكل مجهول":"Your anonymous assessment was saved");
  }catch(e){setError(ratingError(e,ar));}finally{setSaving(null);}
 };
 return <>
  <Button type="button" variant="outline" className="w-full gap-2 border-amber-400/60" onClick={()=>{setOpen(true);void load();}}><Star className="h-4 w-4 text-amber-500"/>{ar?"قيّم مستوى اللاعبين":"Rate players' skill"}</Button>
  <Dialog open={open} onOpenChange={v=>{if(!saving)setOpen(v);}}><DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg" dir={ar?"rtl":"ltr"}>
   <DialogHeader><DialogTitle>{ar?"تقييم مستوى اللاعبين":"Player skill assessments"}</DialogTitle><DialogDescription>{ar?"تقييمك مجهول. لو قيّمت لاعب قبل كده، هتلاقي تقييمك موجود؛ غيّره فقط لو مستواه اتغير بعد الماتش الجديد.":"Your assessment is anonymous. Your previous level is prefilled; change it only after a new match if the player's level has changed."}</DialogDescription></DialogHeader>
   {busy?<p role="status" className="text-sm text-muted-foreground">{ar?"جارٍ التحميل...":"Loading…"}</p>:null}
   {data&&!data.photoEligible?<section className="space-y-3 rounded-xl border border-amber-300 bg-amber-50 p-3 text-amber-950"><p className="font-semibold text-sm">{ar?"ارفع صورتك الشخصية الحقيقية أولاً، مش صورة أفاتار جاهزة.":"Please upload a real personal photo instead of a preset avatar first."}</p><Link className="inline-flex rounded-md border border-amber-400 bg-white px-3 py-2 text-sm font-bold" href="/profile">{ar?"تعديل صورتي الشخصية":"Edit my profile photo"}</Link><Button size="sm" variant="outline" onClick={()=>void load()}><RefreshCw className="me-1 h-3 w-3"/>{ar?"إعادة التحقق":"Recheck"}</Button></section>:null}
   {data?.photoEligible?<label className="flex items-start gap-2 rounded-lg border p-3 text-sm"><input type="checkbox" className="mt-1" checked={checked} onChange={e=>setChecked(e.target.checked)}/><span>{ar?"أؤكد إن صورة البروفايل المرفوعة هي صورتي الشخصية الحقيقية.":"I confirm my uploaded profile picture is my real personal photograph."}</span></label>:null}
   {data&&!data.players.length?<p className="rounded-lg border p-3 text-sm text-muted-foreground">{ar?"مفيش لاعبين مؤهلين للتقييم.":"No eligible players to assess."}</p>:null}
   <div className="space-y-2">
    {data?.players.map(p=>{
     const level=selected[p.participantId]??null;
     const unchanged=level!==null&&level===p.previousLevel;
     return <article className="space-y-2 rounded-xl border p-3" key={p.participantId}>
      <div className="flex items-center justify-between gap-2"><strong dir="auto">{p.name}</strong>{p.previousLevel&&<span className="text-xs text-muted-foreground">{ar?"تقييمك الحالي":"Your current level"}: <b dir="ltr">{levelName(p.previousLevel)}</b></span>}</div>
      <div className="flex flex-wrap items-center gap-2" dir="ltr" aria-label={ar?"اختار المستوى":"Select skill level"}>
       {SKILL_LEVELS.map((label,i)=><button key={label} type="button" className="grid h-11 w-11 place-items-center rounded-lg border disabled:opacity-60" aria-label={label} aria-pressed={level===i+1} title={label} disabled={!p.canChange||!data.photoEligible||!checked||!!saving} onClick={()=>setSelected(s=>({...s,[p.participantId]:i+1}))}><Star aria-hidden="true" className={"h-6 w-6 "+((level??0)>i?"fill-amber-400 text-amber-500":"text-muted-foreground")}/></button>)}
      </div>
      <div className="flex items-center justify-between gap-2">
       <span dir="ltr" className="text-sm font-bold">{level===null?"—":levelName(level)}</span>
       {!p.canChange?<span className="text-xs text-muted-foreground">{ar?"تقدر تغيّره بعد ماتش جديد":"Change after a new match"}</span>:unchanged?<span className="text-xs text-green-700">{ar?"تقييمك محفوظ":"Current rating saved"}</span>:<Button size="sm" disabled={!data.photoEligible||!checked||!level||!!saving} onClick={()=>void submit(p)}>{saving===p.participantId?(ar?"جاري الحفظ":"Saving…"):ar?"حفظ":"Save"}</Button>}
      </div>
     </article>;
    })}
   </div>
   {error&&<p role="alert" className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
  </DialogContent></Dialog>
 </>;
}

type AdminRow={id:string;level:number;sport:string;created_at:string;game_title:string|null;player_name:string;revoked_at:string|null;reason:string|null;is_active:number};
type AdminList={rows:AdminRow[];next:number|null};
export function AdminPlayerSkillRatings(){
 const {lang}=useI18n(),ar=lang==="ar",client=useQueryClient();
 const [rows,setRows]=useState<AdminRow[]>([]),[next,setNext]=useState<number|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(""),[chosen,setChosen]=useState<AdminRow|null>(null),[reason,setReason]=useState("");
 const load=async(before?:number)=>{
  setBusy(true);setError("");try{const d=await send("admin-player-skill-ratings",{action:"list",...(before?{before}:{})}) as AdminList;setRows(s=>before?[...s,...d.rows]:d.rows);setNext(d.next);}catch(e){setError(ratingError(e,ar));}finally{setBusy(false);}
 };
 useEffect(()=>{void load();},[]);
 const revoke=async()=>{
  if(!chosen||!reason.trim()||busy)return;
  setBusy(true);
  try{await send("admin-player-skill-ratings",{action:"revoke",ratingId:chosen.id,reason:reason.trim()});setChosen(null);setReason("");void client.invalidateQueries();await load();toast.success(ar?"تم إلغاء التقييم":"Assessment revoked");}catch(e){setError(ratingError(e,ar));}finally{setBusy(false);}
 };
 return <section className="mx-auto max-w-5xl space-y-4">
  <header className="flex flex-wrap items-center justify-between gap-3"><div><h1 className="text-2xl font-bold">{ar?"تقييمات مستوى اللاعبين":"Player skill ratings"}</h1><p className="text-sm text-muted-foreground">{ar?"التقييمات مجهولة، وتقدر تلغي أي تقييم. إلغاء أحدث تقييم لا يرجّع التقييم السابق.":"Assessments are anonymous. You can revoke any rating; revoking the latest does not restore a prior rating."}</p></div><Button variant="outline" size="sm" disabled={busy} onClick={()=>void load()}>{ar?"تحديث":"Refresh"}</Button></header>
  {error&&<p role="alert" className="text-sm text-red-700">{error}</p>}
  {!busy&&!rows.length&&<p className="rounded-xl border border-dashed p-6 text-muted-foreground">{ar?"لسه مفيش تقييمات":"No peer assessments yet."}</p>}
  <div className="space-y-2">{rows.map(r=><article className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-4" key={r.id}>
   <div><strong>{r.player_name}</strong><p className="text-xs text-muted-foreground">{r.game_title??"—"} · {r.sport} · {new Date(r.created_at).toLocaleDateString(ar?"ar-EG":"en-GB",{timeZone:"Africa/Cairo"})}</p><SkillRatingBadge rating={{level:r.level,count:1}}/>{r.reason&&<p className="text-xs text-muted-foreground">{r.reason}</p>}</div>
   <span className="text-sm">{r.revoked_at?(ar?"ملغي":"Revoked"):r.is_active?(ar?"تقييم حالي":"Current"):(ar?"تقييم سابق / غير فعّال":"Historical / inactive")}</span>
   {!r.revoked_at&&<Button size="sm" variant="outline" className="text-red-600" onClick={()=>{setChosen(r);setReason("");}}>{ar?"إلغاء التقييم":"Revoke assessment"}</Button>}
  </article>)}</div>
  {next&&<Button variant="outline" disabled={busy} onClick={()=>void load(next)}>{ar?"عرض المزيد":"Load more"}</Button>}
  <Dialog open={!!chosen} onOpenChange={v=>{if(!v&&!busy)setChosen(null);}}><DialogContent dir={ar?"rtl":"ltr"}><DialogHeader><DialogTitle>{ar?"إلغاء التقييم":"Revoke assessment"}</DialogTitle><DialogDescription>{ar?"هيتم حفظ سبب الإلغاء في السجل، ويُستبعد التقييم من الحساب فورًا.":"The reason will be logged and the assessment immediately excluded."}</DialogDescription></DialogHeader><label className="block text-sm font-semibold">{ar?"سبب الإلغاء":"Reason"}<textarea className="mt-1 w-full rounded-md border bg-background p-2" value={reason} maxLength={500} onChange={e=>setReason(e.target.value)}/></label><Button variant="destructive" disabled={!reason.trim()||busy} onClick={()=>void revoke()}>{ar?"تأكيد الإلغاء":"Confirm revocation"}</Button></DialogContent></Dialog>
 </section>;
}
