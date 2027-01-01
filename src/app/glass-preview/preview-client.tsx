"use client";
import Link from "next/link";
import { CalendarDays,Clock,MapPin,Users,ArrowUpRight,ShieldCheck,Wallet,Settings,SlidersHorizontal,GraduationCap,Trophy,TrendingUp } from "lucide-react";
import { Card,CardHeader,CardTitle,CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog,DialogTrigger,DialogContent,DialogHeader,DialogTitle,DialogDescription } from "@/components/ui/dialog";
import { GameParticipantNames } from "@/components/games/game-participant-names";
import gameStyles from "@/components/games/game-card-shell.module.css";
import exploreStyles from "@/components/dashboard/member-home.module.css";
const players=[{id:"example-a",player_name:"Player A",is_waitlisted:false,skill_rating:{level:4,count:3},avatar_id:"char-01"},{id:"example-b",player_name:"Player B",is_waitlisted:false,skill_rating:{level:3,count:5},avatar_id:"char-02"},{id:"example-c",player_name:"Player C",is_waitlisted:false,skill_rating:null,avatar_id:"char-03"}];
export function GlassPreview(){
 return <div className="arena-player min-h-screen" dir="ltr">
  <header data-playza-member-header className="sticky top-0 z-30 px-4 py-3 md:px-10">
   <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3">
    <strong className="tracking-tight text-xl" style={{color:"#e4e526"}}>PLAYZA.</strong>
    <nav aria-label="Preview pages" className="flex flex-wrap items-center gap-3 text-xs md:text-sm"><Link href="/">Discover</Link><Link href="/courts">Courts</Link><Link href="/academies">Academies</Link><Link href="/shop">Shop</Link></nav>
    <span className="rounded-full border border-white/20 px-3 py-1 text-[10px] uppercase tracking-widest">PREVIEW · FINAL</span>
   </div>
  </header>
  <main className="max-w-6xl mx-auto px-4 py-9 md:px-10 md:py-14">
    <p className="mb-3 font-semibold text-xs uppercase tracking-[.2em]" style={{color:"#e4e526"}}>DESIGN PREVIEW</p>
    <h1 className="text-4xl md:text-6xl leading-[1.08] font-extrabold tracking-tight">Playza. In a new light.</h1>
    <p dir="rtl" className="text-sm md:text-base text-white/80 max-w-2xl mt-5 text-left">النسخة دي بتوضح تأثير الزجاج على عناصر Playza. البيانات تجريبية ومفيش حجز أو تحويل حقيقي.</p>
    <div className="grid gap-5 mt-8 items-start md:grid-cols-[minmax(290px,360px)_1fr]">
     <article data-game-overview className={gameStyles.cinematicCard} aria-label="Example match">
      <div className={gameStyles.cinematicScene}>
       <div className={gameStyles.cinematicPhoto} style={{backgroundImage:"url('/images/match-cards/volleyball.webp')"}} />
       <div className={gameStyles.cinematicTint}/>
       <div className={gameStyles.cinematicBody}>
        <div className={gameStyles.cinematicTop}><span className={gameStyles.cinematicSport}>Volleyball</span><div className={gameStyles.cinematicBadges}><span className={gameStyles.cinematicStatus}>Open</span><span className={gameStyles.cinematicGender}>Mixed</span><span className={gameStyles.cinematicLevel}>Any level</span></div></div>
        <div className={gameStyles.matchSummary}><h3 className={gameStyles.cinematicTitle}>Friday Volleyball</h3><div className={gameStyles.cinematicWhen}><span><CalendarDays/> Friday, 1 Jan</span><span><Clock/> 8–10 PM</span></div><div className={gameStyles.cinematicWhere}><MapPin/> Fifth Settlement</div></div>
        <div className={gameStyles.cinematicBottom}><div className={gameStyles.cinematicMetrics}><div className={gameStyles.cinematicPrice}><strong>EGP 100</strong><small>per player</small></div><div className={gameStyles.cinematicProgress}><div className={gameStyles.cinematicProgressText}><span><Users/> 12 / 18 players</span><span>6 spots left</span></div><div className={gameStyles.cinematicTrack}><div style={{width:"67%"}}/></div></div></div><div className={gameStyles.cinematicActions}><Dialog><DialogTrigger asChild><button type="button" className={gameStyles.cinematicJoin}>Preview booking <ArrowUpRight size={16}/></button></DialogTrigger><DialogContent dir="ltr" className="arena-player"><DialogHeader><DialogTitle>Booking preview</DialogTitle><DialogDescription className="text-white/75">This is a sample. No booking or payment is created.</DialogDescription></DialogHeader><Input className="bg-card" placeholder="Your name" aria-label="Your name"/><Button type="button" variant="outline">Example action</Button></DialogContent></Dialog></div></div>
       </div>
      </div>
      <div className={gameStyles.cinematicExpanded}><div className="p-3"><GameParticipantNames participants={players} premium defaultOpen/></div></div>
     </article>
     <div className="grid gap-5">
      <Card><CardHeader><CardTitle className="text-lg">Filter &amp; search</CardTitle></CardHeader><CardContent className="space-y-4"><div className="flex flex-col gap-3 sm:flex-row"><Input placeholder="Search games, courts or academies" aria-label="Search example"/><Button type="button"><SlidersHorizontal className="size-4"/> Filters</Button></div><div className="flex flex-wrap gap-2"><Button type="button">Volleyball</Button><Button type="button" variant="outline">Basketball</Button><Button type="button" variant="outline">Padel</Button></div></CardContent></Card>
      <div className="grid grid-cols-2 gap-3 sm:gap-4">
       <Card><CardHeader><Wallet className="size-5 text-primary"/><CardTitle className="text-sm">Wallet</CardTitle></CardHeader><CardContent><strong className="text-2xl">EGP 250</strong><p className="text-xs text-muted-foreground">Example balance</p></CardContent></Card>
       <Card><CardHeader><ShieldCheck className="size-5 text-primary"/><CardTitle className="text-sm">Bookings</CardTitle></CardHeader><CardContent><strong className="text-2xl">3</strong><p className="text-xs text-muted-foreground">Confirmed / sample</p></CardContent></Card>
      </div>
      <Card><CardHeader><CardTitle className="text-lg flex items-center gap-2"><Settings size={18}/> Admin &amp; actions</CardTitle></CardHeader><CardContent><div className="grid gap-2"><div className="border rounded-lg bg-card p-3 flex items-center justify-between gap-2"><span className="text-sm">Pending refund · Example</span><span className="text-xs" style={{color:"#e4e526"}}>Review</span></div><div className="flex gap-2 flex-wrap mt-2"><Button type="button">Approve</Button><Button type="button" variant="outline">Details</Button><Button type="button" variant="destructive">Cancel</Button></div></div></CardContent></Card>
      <p className="text-sm text-white/70">You can also open the real QA pages from the menu above to review the new styling across the site.</p>
     </div>
    </div>
    <section className="mt-12" aria-label="Explore Playza artwork">
     <header className={exploreStyles.premiumExploreHeader}><h2>Explore <span className={exploreStyles.premiumExploreAccent}>Playza</span></h2><p>New emerald artwork across the four sections.</p></header>
     <nav className={exploreStyles.premiumCategories}>
      {[{name:"Academies & training",image:"academies",description:"Discover academies",href:"/academies",Icon:GraduationCap},{name:"Tournaments",image:"tournaments",description:"Join and compete",href:"/tournaments",Icon:Trophy},{name:"My training bookings",image:"training-bookings",description:"Manage training",href:"/academy-bookings",Icon:CalendarDays},{name:"My progress",image:"progress",description:"Track your performance",href:"/profile#evaluations",Icon:TrendingUp}].map(({name,image,description,href,Icon})=><Link key={image} href={href} className={exploreStyles.premiumCategory} aria-label={name}><span aria-hidden className={exploreStyles.premiumCategoryPhoto} style={{backgroundImage:'url("/images/explore/'+image+'.webp?v='+(image==="academies"?"emerald-20270101-hijab":"emerald-20270101")+'")'}}/><span aria-hidden className={exploreStyles.premiumCategoryShade}/><span className={exploreStyles.premiumCategoryContent}><span className={exploreStyles.premiumCategoryIcon}><Icon size={23}/></span><strong>{name}</strong><span className={exploreStyles.premiumCategoryDescription}>{description}</span></span><span aria-hidden className={exploreStyles.premiumCategoryArrow}><ArrowUpRight size={21}/></span></Link>)}
     </nav>
    </section>
  </main>
  <footer data-playza-footer className="border-t px-4 py-6 text-center text-xs text-white/70">PLAYZA · Design preview only</footer>
 </div>;
}
