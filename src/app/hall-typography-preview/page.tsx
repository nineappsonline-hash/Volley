import type {Metadata} from "next";
import {notFound} from "next/navigation";
import {JanuaryRewardBanner} from "@/components/dashboard/monthly-hall-of-fame";
export const metadata:Metadata={title:"Playza January Typography – preview only",robots:{index:false,follow:false}};
export const dynamic="force-dynamic";
export default function HallTypographyPreview(){
 if(process.env.PLAYZA_QA_WEB!=="true")notFound();
 return <main className="arena-player min-h-screen" style={{padding:"36px 16px",color:"#f4f7fa"}}>
  <div style={{maxWidth:1070,margin:"0 auto"}}>
   <header dir="ltr" style={{marginBottom:20}}><h1 style={{fontFamily:"var(--font-manrope)",fontSize:27,fontWeight:850,margin:0}}>January reward typography</h1><p style={{color:"#d5ebe3",marginTop:6,fontSize:14}}>Design preview only · live Playza is unchanged</p></header>
   <section dir="ltr" style={{maxWidth:680,marginBottom:24}}><h2 style={{fontSize:15,fontWeight:700,marginBottom:10}}>English · desktop</h2><JanuaryRewardBanner ar={false}/></section>
   <section dir="rtl" style={{maxWidth:680,marginBottom:24}}><h2 style={{fontSize:15,fontWeight:700,marginBottom:10}}>العربية · ديسكتوب</h2><JanuaryRewardBanner ar/></section>
   <div style={{display:"flex",flexWrap:"wrap",gap:18}}><section dir="ltr" style={{width:340,maxWidth:"100%"}}><h2 style={{fontSize:15,fontWeight:700,marginBottom:10}}>English · mobile</h2><JanuaryRewardBanner ar={false}/></section><section dir="rtl" style={{width:340,maxWidth:"100%"}}><h2 style={{fontSize:15,fontWeight:700,marginBottom:10}}>العربية · موبايل</h2><JanuaryRewardBanner ar/></section></div>
  </div>
 </main>;
}