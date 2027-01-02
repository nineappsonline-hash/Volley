"use client";

import {useEffect,useRef,useState,type ComponentProps} from "react";
import {AlertCircle,ArrowLeft,ArrowRight,Check,ImagePlus,LandPlot,Loader2,MapPin,Plus,ShieldCheck,Trash2,Trophy,X} from "lucide-react";
import {useQuery} from "@tanstack/react-query";
import {Button} from "@/components/ui/button";
import {Input} from "@/components/ui/input";
import {Label} from "@/components/ui/label";
import {Select,SelectContent,SelectItem,SelectTrigger,SelectValue} from "@/components/ui/select";
import {LocationFields} from "@/components/shared/location-fields";
import {MapPicker} from "@/components/shared/map-picker";
import {useI18n} from "@/lib/i18n";
import {useCloudflareApplication,applicationRequest} from "@/lib/cloudflare/application-client";
import {createClient} from "@/lib/supabase/client";
import {uploadSignupCourtPhoto} from "@/lib/court-photo-upload";
import {missingCourtSubmissionFields} from "@/lib/court-submission";
import {COURT_REVIEW_FIELDS} from "@/lib/court-review";
import {workingHoursFromCourtAvailability} from "@/lib/venue-slots";
import {SPORT_LABEL_KEYS} from "@/lib/sport-labels";
import {academyCourtIssues,academyCourtSubmission,type AcademyCourtDraft,type AcademyCourtSection,type CourtSubmissionDraft} from "@/lib/academy-court-draft";
import {addOwnerScheduleWindows,type OwnerScheduleWindow} from "@/lib/owner-onboarding-schedule";
import styles from "./academy-founder.module.css";

type Sport={id:string;name:string};

export function AcademyCourtEditor({draft,onChange,onDone,onBack,academySports,designPreview=false}:{
  draft:AcademyCourtDraft;
  onChange:(draft:AcademyCourtDraft)=>void;
  onDone:(submission:CourtSubmissionDraft)=>void;
  onBack:()=>void;
  academySports:string[];
  designPreview?:boolean;
}) {
  const {lang,t}=useI18n(),ar=lang==="ar";
  const tr=(a:string,e:string)=>ar?a:e;
  const native=useCloudflareApplication();
  const sports=useQuery({queryKey:["academy-court-sports",native],queryFn:async()=>{
    if(native)return (await applicationRequest<{rows:Sport[]}>("/api/cloudflare/catalog/court-sports")).rows;
    const {data,error}=await createClient().rpc("court_sports");
    if(error)throw error;return data as Sport[];
  }});
  const [part,setPart]=useState<AcademyCourtSection>(0);
  const [error,setError]=useState("");
  const [uploadError,setUploadError]=useState("");
  const [uploading,setUploading]=useState(false);
  const uploadLock=useRef(false),latest=useRef(draft),photoInput=useRef<HTMLInputElement>(null),heading=useRef<HTMLHeadingElement>(null);
  const [attempted,setAttempted]=useState(false);
  latest.current=draft;
  const update=(patch:Partial<AcademyCourtDraft>)=>{
    const next={...latest.current,...patch};latest.current=next;onChange(next);setError("");
  };
  const move=(next:AcademyCourtSection)=>{setPart(next);setError("");setAttempted(false);};
  useEffect(()=>{heading.current?.focus({preventScroll:true});heading.current?.scrollIntoView({block:"start",behavior:"auto"});},[part]);
  const issues=academyCourtIssues(draft);
  const current=issues.filter(i=>i.section===part);
  const sortedSports=[...(sports.data??[])].sort((a,b)=>Number(academySports.includes(b.name))-Number(academySports.includes(a.name))||a.name.localeCompare(b.name));
  const sportLabel=(name:string)=>SPORT_LABEL_KEYS[name]?t(SPORT_LABEL_KEYS[name]):name;
  const field=(name:keyof AcademyCourtDraft,label:string,props:ComponentProps<typeof Input>={})=><div className={styles.field}>
    <Label htmlFor={`academy-court-${name}`}>{label}</Label>
    <Input {...props} id={`academy-court-${name}`} value={String(draft[name]??"")} onChange={e=>update({[name]:e.target.value})} aria-invalid={attempted&&current.some(i=>i.field===name)}/>
    {attempted&&current.some(i=>i.field===name)&&<p className={styles.error}>{ar?current.find(i=>i.field===name)?.ar:current.find(i=>i.field===name)?.en}</p>}
  </div>;
  async function photosChanged(files:File[]){
    if(designPreview||!files.length||uploadLock.current)return;
    if(latest.current.photos.length+files.length>20){setUploadError(tr("تقدر تضيف لحد 20 صورة للملعب.","You can add up to 20 court photos."));return;}
    uploadLock.current=true;setUploading(true);setUploadError("");let failed=0;
    try{
      for(const file of files){
        try{const url=await uploadSignupCourtPhoto(file);const next=[...latest.current.photos,url];update({photos:next,coverUrl:latest.current.coverUrl??url});}catch{failed++;}
      }
      if(failed)setUploadError(tr("في صور ما اترفعتش. الصور اللي اترفعت موجودة، ارفع الباقي تاني. (JPG أو PNG أو WebP، 4 ميجا للصورة)","Some uploads failed. Your successful photos are saved; retry the rest (JPG, PNG or WebP, 4 MB each)."));
    } finally{uploadLock.current=false;setUploading(false);if(photoInput.current)photoInput.current.value="";}
  }
  const next=()=>{
    if(uploadLock.current)return;
    setAttempted(true);
    if(current.length){setError(ar?current[0].ar:current[0].en);document.getElementById(`academy-court-${current[0].field}`)?.focus();return;}
    if(part<2){move((part+1) as AcademyCourtSection);return;}
    if(issues.length){move(issues[0].section);setError(ar?issues[0].ar:issues[0].en);return;}
    const details=academyCourtSubmission(latest.current);
    const missing=missingCourtSubmissionFields(details);
    if(missing.length){setError(missing.map(f=>COURT_REVIEW_FIELDS[f][ar?"ar":"en"]).join(" · "));return;}
    onDone({...details,working_hours:workingHoursFromCourtAvailability(details.court_availability??[])});
  };
  const titles=[tr("بيانات الملعب","Court details"),tr("الموقع والتواصل","Location & contact"),tr("المواعيد والصور","Hours & photos")];
  const subtitles=[tr("اكتب البيانات الأساسية للملعب اللي الأكاديمية بتتمرن فيه، حتى لو مش ملكك.","Tell us about the court your academy uses, even if you don't own it."),tr("حدد المدينة والعنوان ورابط الخريطة ورقم التواصل مع الملعب.","Choose its city, full address, map link and contact number."),tr("حدد الإتاحة الأسبوعية وارفع صور حقيقية للملعب. هيتراجع قبل أي نشر.","Set opening hours and upload real court photos. The court will be reviewed before publication.")];
  return <section className={styles.courtEditor} aria-labelledby="academy-court-heading">
    <div className={styles.courtEditorTop}>
      <button type="button" className={styles.textBack} disabled={uploading} onClick={onBack}><ArrowLeft className="rtl:rotate-180" aria-hidden="true"/>{tr("رجوع للملاعب","Back to courts")}</button>
      <span className={styles.courtDraftTag}><ShieldCheck aria-hidden="true"/>{tr("مسودة خاصة","Private draft")}</span>
    </div>
    <header className={styles.courtEditorHeading}>
      <div className={styles.courtMarker}>0{part+1}<span>/03</span></div>
      <div><h3 id="academy-court-heading" tabIndex={-1} ref={heading}>{titles[part]}</h3><p>{subtitles[part]}</p></div>
    </header>
    <nav className={styles.courtSteps} aria-label={tr("خطوات إضافة ملعب","Court setup steps")}>
      {titles.map((title,i)=><button key={title} type="button" data-complete={i<part} aria-current={i===part?"step":undefined} disabled={i>=part||uploading} onClick={()=>move(i as AcademyCourtSection)}>{i<part?<Check aria-hidden="true"/>:<span>0{i+1}</span>}{title}</button>)}
    </nav>
    {part===0&&<div className={styles.courtBody}>
      {field("name",tr("اسم الملعب *","Court name *"),{maxLength:150,placeholder:tr("مثال: ملعب المدرسة","e.g. School sports court")})}
      <div className={styles.field}>
        <Label htmlFor="academy-court-sportId">{tr("الرياضة *","Sport *")}</Label>
        <Select value={draft.sportId} onValueChange={id=>update({sportId:id,sportName:sortedSports.find(s=>s.id===id)?.name??""})}>
          <SelectTrigger id="academy-court-sportId" aria-invalid={attempted&&current.some(i=>i.field==="sportId")}><SelectValue placeholder={tr("اختار الرياضة","Choose a sport")}/></SelectTrigger>
          <SelectContent>{sortedSports.map(s=><SelectItem key={s.id} value={s.id}>{sportLabel(s.name)}</SelectItem>)}</SelectContent>
        </Select>
        {sports.isPending&&<p role="status" className={styles.hint}>{tr("جاري تحميل الرياضات…","Loading sports…")}</p>}
        {sports.isError&&<button type="button" className={styles.textBack} onClick={()=>void sports.refetch()}>{tr("الرياضات ما اتحملتش، جرّب تاني","Couldn't load sports. Retry")}</button>}
      </div>
      <div className={styles.courtGrid}>
        {field("courtCount",tr("عدد الملاعب الفرعية *","Number of courts *"),{type:"number",min:1,max:100,step:1,dir:"ltr"})}
        {field("rentalCost",tr("سعر إيجار الساعة (ج.م) *","Hourly rental (EGP) *"),{type:"number",min:0,step:.01,inputMode:"decimal",dir:"ltr",placeholder:"0.00"})}
      </div>
      <p className={styles.hint}>{tr("السعر هو تكلفة تأجير الملعب، مش اشتراك المتدرب في الأكاديمية.","This is the court rental rate, not your academy's training subscription price.")}</p>
      <details className={styles.courtOptional}>
        <summary>{tr("بيانات إضافية (اختياري)","Additional details (optional)")}</summary>
        <div className={styles.courtGrid}>
          {field("rentalHours",tr("مدة الإيجار بالساعات","Rental duration in hours"),{type:"number",min:1/60,max:24,step:.5,dir:"ltr"})}
          {field("capacity",tr("سعة اللاعبين","Player capacity"),{type:"number",min:1,max:10000,step:1,dir:"ltr"})}
          {field("schoolName",tr("المنشأة أو المدرسة","Facility or school"),{maxLength:150})}
        </div>
      </details>
    </div>}
    {part===1&&<div className={styles.courtBody}>
      <LocationFields country={draft.country} governorate={draft.governorate} city={draft.area}
        onCountryChange={country=>update({country,governorate:"",area:""})}
        onGovernorateChange={governorate=>update({governorate,area:""})}
        onCityChange={area=>update({area})}/>
      {field("address",tr("العنوان بالتفصيل *","Full address *"),{maxLength:500,placeholder:tr("شارع، رقم المبنى، اسم النادي أو المدرسة","Street, building number, club or school")})}
      {field("locationLink",tr("رابط خرائط جوجل *","Google Maps link *"),{type:"url",maxLength:1000,dir:"ltr",placeholder:"https://maps.google.com/…"})}
      <p className={styles.hint}>{tr("من خرائط جوجل، افتح المكان واضغط مشاركة وانسخ الرابط هنا.","Open the place in Google Maps, choose Share and paste the link here.")}</p>
      <details className={styles.courtOptional}>
        <summary>{tr("تحديد نقطة الخريطة (اختياري)","Pin the map (optional)")}</summary>
        <MapPicker lat={draft.lat} lng={draft.lng} onChange={loc=>update({lat:loc.lat,lng:loc.lng,...(loc.label?{address:loc.label}:{})})} hint={tr("حدد نقطة الملعب لو تحب.","Pin the court if you'd like.")}/>
      </details>
      {field("phone",tr("رقم التواصل للملعب *","Court contact number *"),{type:"tel",dir:"ltr",maxLength:40,placeholder:"01…"})}
    </div>}
    {part===2&&<div className={styles.courtBody}>
      <AcademySchedule value={draft.availability} onChange={availability=>update({availability})} count={Math.min(100,Math.max(1,Math.floor(Number(draft.courtCount)||1)))}/>
      <div className={styles.courtPhotoSection}>
        <div><h4>{tr("صور الملعب *","Court photos *")}</h4><p className={styles.hint}>{tr("صورة واحدة على الأقل. JPG أو PNG أو WebP، حد أقصى 4 ميجا للصورة. الصور مسودة خاصة لحد اعتماد الإدارة.","At least one photo. JPG, PNG or WebP, up to 4 MB each. Photos are private drafts until review.")}</p></div>
        <div className={styles.courtPhotoGrid}>
          {draft.photos.map((url,i)=><div key={url} className={styles.courtPhoto}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={url} alt={tr(`صورة الملعب ${i+1}`,`Court photo ${i+1}`)}/>
            <button type="button" disabled={uploading} className={styles.photoRemove} aria-label={tr(`إزالة صورة ${i+1}`,`Remove photo ${i+1}`)} onClick={()=>{const photos=draft.photos.filter(p=>p!==url);update({photos,coverUrl:draft.coverUrl===url?photos[0]??null:draft.coverUrl});}}><X aria-hidden="true"/></button>
            <button type="button" disabled={uploading} className={styles.photoCover} aria-pressed={draft.coverUrl===url} onClick={()=>update({coverUrl:url})}>{draft.coverUrl===url?tr("الغلاف","Cover"):tr("اختار غلاف","Make cover")}</button>
          </div>)}
          <button type="button" className={styles.courtUpload} aria-busy={uploading} disabled={designPreview||uploading||draft.photos.length>=20} onClick={()=>photoInput.current?.click()}>
            {uploading?<Loader2 className="animate-spin" aria-hidden="true"/>:<ImagePlus aria-hidden="true"/>}<strong>{uploading?tr("جاري الرفع…","Uploading…"):tr("ضيف صور","Add photos")}</strong><small>{draft.photos.length}/20</small>
          </button>
          <input ref={photoInput} type="file" accept="image/jpeg,image/png,image/webp" multiple hidden aria-label={tr("رفع صور الملعب","Upload court photos")} onChange={e=>{const files=Array.from(e.target.files??[]);e.target.value="";void photosChanged(files);}}/>
        </div>
        {designPreview&&<p className={styles.hint}>{tr("رفع الصور متوقف في معاينة التصميم فقط.","Photo upload is disabled in design preview only.")}</p>}
        {uploadError&&<p role="alert" className={styles.error}>{uploadError}</p>}
      </div>
    </div>}
    {error&&<p className={styles.errorBanner} role="alert"><AlertCircle aria-hidden="true"/>{error}</p>}
    <footer className={styles.courtFooter}>
      <Button type="button" variant="outline" disabled={uploading} onClick={()=>part===0?onBack():move((part-1) as AcademyCourtSection)}><ArrowLeft className="rtl:rotate-180" aria-hidden="true"/>{part===0?tr("حفظ المسودة والرجوع","Save draft & back"):tr("رجوع","Back")}</Button>
      <Button type="button" disabled={uploading} onClick={next}>{part===2?<Check aria-hidden="true"/>:<ArrowRight className="rtl:rotate-180" aria-hidden="true"/>}{part===2?tr("أضف الملعب للطلب","Add court to request"):tr("متابعة","Continue")}</Button>
    </footer>
  </section>;
}

function AcademySchedule({value,onChange,count}:{value:OwnerScheduleWindow[];onChange:(v:OwnerScheduleWindow[])=>void;count:number}){
  const {lang}=useI18n(),ar=lang==="ar",tr=(a:string,e:string)=>ar?a:e;
  const days=ar?["الأحد","الإثنين","الثلاثاء","الأربعاء","الخميس","الجمعة","السبت"]:["Sun","Mon","Tue","Wed","Thu","Fri","Sat"];
  const [selected,setSelected]=useState<number[]>([]);
  const [start,setStart]=useState("09:00"),[end,setEnd]=useState("22:00"),[court,setCourt]=useState<number|"all">("all"),[error,setError]=useState("");
  const groups=new Map<string,OwnerScheduleWindow[]>();
  // Group by identical hours *and* court, keeping the actual stored weekdays exact.
  value.forEach(w=>{const key=w.court_number+":"+w.start+":"+w.end;groups.set(key,[...(groups.get(key)??[]),w]);});
  const add=()=>{
    const result=addOwnerScheduleWindows(value,selected,start,end,count,count===1?"all":court);
    if("error" in result){setError({days:tr("اختار يوم واحد على الأقل.","Choose at least one day."),hours:tr("وقت القفل لازم يكون بعد الفتح.","Closing time must be after opening."),courts:tr("اختار ملعب صحيح.","Choose a valid court."),overlap:tr("المواعيد دي بتتداخل مع مواعيد محفوظة.","This overlaps a saved window."),limit:tr("عدد المواعيد أكبر من الحد المسموح.","Too many opening-hour windows.")}[result.error]);return;}
    setError("");onChange(result.windows);
  };
  return <fieldset className={styles.courtSchedule}>
    <legend>{tr("مواعيد العمل الأسبوعية *","Weekly opening hours *")}</legend>
    <p className={styles.hint}>{tr("اختار الأيام وساعات الفتح والقفل، واضغط إضافة للمواعيد. أي وقت مش مسجل هيبقى مقفول.","Choose the open days and times, then add them. All unlisted times are closed.")}</p>
    <div className={styles.dayPresets}>
      <button type="button" onClick={()=>setSelected([0,1,2,3,4,5,6])}>{tr("كل الأيام","Every day")}</button>
      <button type="button" onClick={()=>setSelected([0,1,2,3,4])}>{tr("الأحد–الخميس","Sun–Thu")}</button>
      <button type="button" onClick={()=>setSelected([5,6])}>{tr("الجمعة–السبت","Fri–Sat")}</button>
      <button type="button" onClick={()=>setSelected([])}>{tr("مسح","Clear")}</button>
    </div>
    <div className={styles.dayGrid} role="group" aria-label={tr("أيام العمل","Opening days")}>{days.map((day,i)=><button key={day} type="button" aria-pressed={selected.includes(i)} onClick={()=>setSelected(old=>old.includes(i)?old.filter(d=>d!==i):[...old,i])}>{day}</button>)}</div>
    <div className={styles.courtGrid}>
      <label className={styles.field}>{tr("الفتح","Opens at")}<Input type="time" dir="ltr" value={start} onChange={e=>setStart(e.target.value)}/></label>
      <label className={styles.field}>{tr("القفل","Closes at")}<Input type="time" dir="ltr" value={end} onChange={e=>setEnd(e.target.value)}/></label>
    </div>
    {count>1&&<label className={styles.field}>{tr("طبّق على","Apply to")}<select value={court} onChange={e=>setCourt(e.target.value==="all"?"all":Number(e.target.value))}><option value="all">{tr("كل الملاعب","All courts")}</option>{Array.from({length:count},(_,i)=><option key={i+1} value={i+1}>{tr("ملعب","Court")} {i+1}</option>)}</select></label>}
    <Button type="button" variant="outline" onClick={add}><Plus aria-hidden="true"/>{tr("إضافة للمواعيد","Add to schedule")}</Button>
    {error&&<p role="alert" className={styles.error}>{error}</p>}
    <div aria-live="polite" className={styles.scheduleSaved}>{value.length?<><strong>{tr("المواعيد المضافة","Saved opening hours")} · {value.length}</strong>{[...groups.entries()].map(([key,rows])=><div key={key}><span><b dir="ltr">{rows[0].start} – {rows[0].end}</b><small>{[...new Set(rows.map(r=>r.weekday))].sort((a,b)=>a-b).map(d=>days[d]).join(" · ")} · {tr("ملعب","Court")} {rows[0].court_number}</small></span><button type="button" aria-label={tr("إزالة فترة العمل "+key,"Remove hours "+key)} onClick={()=>onChange(value.filter(r=>!rows.includes(r)))}><Trash2 aria-hidden="true"/></button></div>)}</>:<p className={styles.hint}>{tr("لسه مفيش مواعيد مضافة.","No opening hours added yet.")}</p>}</div>
  </fieldset>;
}
