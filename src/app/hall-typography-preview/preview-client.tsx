"use client";
import {useState} from "react";
import {JanuaryRewardBanner} from "@/components/dashboard/monthly-hall-of-fame";
export function PreviewClient(){
 const [replay,setReplay]=useState(0);
 return <main className="arena-player min-h-screen" style={{padding:"32px 16px",color:"#f4f7fa"}}>
  <div style={{maxWidth:1100,margin:"0 auto"}}>
   <header dir="ltr" style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:12,flexWrap:"wrap",marginBottom:20}}><div><h1 style={{fontFamily:"var(--font-manrope)",fontSize:27,fontWeight:850,margin:0}}>January reward · kinetic typography</h1><p style={{color:"#d5ebe3",marginTop:6,fontSize:14}}>Design preview only · live Playza is unchanged</p></div><button type="button" onClick={()=>setReplay(n=>n+1)} style={{background:"#e4e526",color:"#003c33",padding:"12px 18px",fontWeight:850,borderRadius:8,minHeight:44}}>Replay animation</button></header>
   <section dir="ltr" style={{maxWidth:680,marginBottom:24}}><h2 style={{fontSize:15,fontWeight:700,marginBottom:10}}>English · desktop</h2><JanuaryRewardBanner key={"en-"+replay} ar={false}/></section>
   <section dir="rtl" style={{maxWidth:680,marginBottom:24}}><h2 style={{fontSize:15,fontWeight:700,marginBottom:10}}>العربية · ديسكتوب</h2><JanuaryRewardBanner key={"ar-"+replay} ar/></section>
   <div style={{display:"flex",flexWrap:"wrap",gap:18}}><section dir="ltr" style={{width:340,maxWidth:"100%"}}><h2 style={{fontSize:15,fontWeight:700,marginBottom:10}}>English · mobile</h2><JanuaryRewardBanner key={"en-m-"+replay} ar={false}/></section><section dir="rtl" style={{width:340,maxWidth:"100%"}}><h2 style={{fontSize:15,fontWeight:700,marginBottom:10}}>العربية · موبايل</h2><JanuaryRewardBanner key={"ar-m-"+replay} ar/></section></div>
  </div>
 </main>;
}