"use client";

import { useState } from "react";
import { CalendarDays, Eye, EyeOff, Plus, Trash2 } from "lucide-react";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n";
import { addOwnerScheduleWindows, type OwnerScheduleWindow } from "@/lib/owner-onboarding-schedule";
import styles from "./owner-signup-form.module.css";

export function OwnerPasswordField({id,label,value,onChange}:{id:string;label:string;value:string;onChange:(value:string)=>void}) {
  const {lang}=useI18n();
  const [visible,setVisible]=useState(false);
  const show=lang==="ar" ? visible?"اخفي كلمة السر":"اظهر كلمة السر" : visible?"Hide password":"Show password";
  return <div>
    <Label htmlFor={id}>{label} *</Label>
    <div className={styles.passwordField}>
      <Input id={id} type={visible?"text":"password"} value={value} onChange={e=>onChange(e.target.value)} dir="ltr" autoComplete="new-password" required />
      <button type="button" aria-label={show} aria-pressed={visible} onClick={()=>setVisible(v=>!v)}>{visible?<EyeOff size={19}/>:<Eye size={19}/>}</button>
    </div>
  </div>;
}
export function OwnerScheduleEditor({value,onChange,courtCount}:{value:OwnerScheduleWindow[];onChange:(value:OwnerScheduleWindow[])=>void;courtCount:number}) {
  const {lang}=useI18n();
  const ar=lang==="ar";
  const copy=(en:string,arabic:string)=>ar?arabic:en;
  const days=ar?["الأحد","الإثنين","الثلاثاء","الأربعاء","الخميس","الجمعة","السبت"]:["Sun","Mon","Tue","Wed","Thu","Fri","Sat"];
  const [selected,setSelected]=useState<number[]>([]);
  const [start,setStart]=useState("09:00");
  const [end,setEnd]=useState("22:00");
  const [court,setCourt]=useState<number|"all">("all");
  const [error,setError]=useState("");
  // Group only matching day patterns, so distinct court/day combinations are
  // never presented as if every court were available on every displayed day.
  const perCourt = new Map<string,OwnerScheduleWindow[]>();
  value.forEach(w => { const key = w.court_number + "|" + w.start + "|" + w.end; perCourt.set(key,[...(perCourt.get(key) ?? []),w]); });
  const groups = new Map<string,OwnerScheduleWindow[]>();
  perCourt.forEach(rows => {
    const pattern = [...new Set(rows.map(w=>w.weekday))].sort().join(",");
    const key = rows[0].start + "–" + rows[0].end + "|" + pattern;
    groups.set(key,[...(groups.get(key) ?? []),...rows]);
  });
  const time=(v:string)=>{const [h,m]=v.split(":").map(Number);return `${h%12||12}:${String(m).padStart(2,"0")} ${h>=12?copy("PM","م"):copy("AM","ص")}`;};
  const add=()=>{
    const result=addOwnerScheduleWindows(value,selected,start,end,courtCount,courtCount===1?"all":court);
    if("error" in result){
      setError({
        days:copy("Choose at least one day.", "اختار يوم واحد على الأقل."),
        hours:copy("Closing time must be after opening time.", "وقت القفل لازم يكون بعد وقت الفتح."),
        courts:copy("Choose a valid court.", "اختار ملعب صحيح."),
        overlap:copy("This overlaps a saved time. Remove the old block or choose another time.", "الفترة دي بتتداخل مع مواعيد محفوظة. احذفها أو اختار وقت تاني."),
        limit:copy("Too many availability windows. Combine repeated hours.", "في فترات متاحة كتير. جمّع المواعيد المتشابهة."),
      }[result.error]);
      return;
    }
    setError("");onChange(result.windows);
  };
  return <fieldset className={styles.schedule}>
    <legend><CalendarDays size={18}/>{copy("Weekly opening hours", "مواعيد العمل الأسبوعية")} *</legend>
    <p className={styles.hint}>{copy("Choose the days and hours, then add them to the schedule. Unlisted times are closed.", "اختار الأيام والساعات واضغط إضافة للمواعيد. أي وقت مش مسجل هيبقى مقفول.")}</p>
    <div className={styles.dayActions}>
      <button type="button" onClick={()=>setSelected([0,1,2,3,4,5,6])}>{copy("Every day","كل الأيام")}</button>
      <button type="button" onClick={()=>setSelected([0,1,2,3,4])}>{copy("Sun–Thu","الأحد–الخميس")}</button>
      <button type="button" onClick={()=>setSelected([5,6])}>{copy("Fri–Sat","الجمعة–السبت")}</button>
      <button type="button" onClick={()=>setSelected([])}>{copy("Clear","مسح")}</button>
    </div>
    <div className={styles.dayChoices} role="group" aria-label={copy("Opening days","أيام العمل")}>
      {days.map((day,i)=><button key={day} type="button" aria-pressed={selected.includes(i)} onClick={()=>setSelected(old=>old.includes(i)?old.filter(n=>n!==i):[...old,i])}>{day}</button>)}
    </div>
    <div className={styles.grid}>
      <label>{copy("Opens at","الفتح")}<Input type="time" dir="ltr" value={start} onChange={e=>setStart(e.target.value)}/></label>
      <label>{copy("Closes at","القفل")}<Input type="time" dir="ltr" value={end} onChange={e=>setEnd(e.target.value)}/></label>
    </div>
    {courtCount>1&&<label>{copy("Apply to","طبّق على")}<select aria-label={copy("Applicable court","الملعب المطلوب")} value={court} onChange={e=>setCourt(e.target.value==="all"?"all":Number(e.target.value))}><option value="all">{copy("All courts","كل الملاعب")}</option>{Array.from({length:courtCount},(_,i)=><option key={i+1} value={i+1}>{copy("Court","ملعب")} {i+1}</option>)}</select></label>}
    <Button type="button" variant="outline" onClick={add}><Plus size={17}/>{copy("Add to schedule","إضافة للمواعيد")}</Button>
    {error&&<p role="alert" className={styles.error}>{error}</p>}
    <div className={styles.savedHours} aria-live="polite">
      {value.length ? <>
        <strong>{copy("Saved availability","المواعيد المضافة")} · {value.length} {copy("windows","فترة")}</strong>
        {[...groups.entries()].map(([key,rows])=>{
          const courts=[...new Set(rows.map(r=>r.court_number))];
          const selectedDays=[...new Set(rows.map(r=>r.weekday))].sort();
          return <div key={key} className={styles.savedSlot}>
            <div><strong dir="ltr">{time(rows[0].start)} – {time(rows[0].end)}</strong><small>{selectedDays.map(n=>days[n]).join(" · ")} · {copy("Court","ملعب")} {courts.join(", ")}</small></div>
            <button type="button" aria-label={copy("Remove time block "+key,"احذف الفترة "+key)} onClick={()=>onChange(value.filter(r=>!rows.includes(r)))}><Trash2 size={17}/></button>
          </div>;
        })}
        <p className={styles.hint}>{copy("To change a saved block, remove it and add the updated times.","لتغيير فترة محفوظة، احذفها وضيف المواعيد الجديدة.")}</p>
      </> : <p className={styles.hint}>{copy("No opening hours added yet.","لسه مفيش مواعيد عمل مضافة.")}</p>}
    </div>
  </fieldset>;
}
