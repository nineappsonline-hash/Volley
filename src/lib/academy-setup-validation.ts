/** Client guidance for setup; native server still validates all fields atomically. */
type SetupDraft = { coaches: {name:string;phone:string;specialty:string}[]; slots: {weekday:number;time:string}[]; monthlySessions:string; monthlyPrice:string; tryoutPrice:string };
export function validateSetupDraft(draft: SetupDraft, arabic: boolean): {step:1|2|3;message:string}|null {
  const m=(ar:string,en:string)=>arabic?ar:en;
  if(draft.coaches.length>30) return {step:1,message:m("تقدر تضيف لحد 30 مدرب.","Add up to 30 coaches.")};
  for(const c of draft.coaches){
    if(!c.name.trim()&&!c.phone.trim()&&!c.specialty.trim()) continue;
    if(!c.name.trim()||c.name.trim().length>100||c.specialty.trim().length>150) return {step:1,message:m("اكتب اسم المدرب أو شيل السطر الناقص.","Enter the coach name or remove the incomplete row.")};
    if(c.phone.trim()&&(!/^[+()0-9 .-]+$/.test(c.phone.trim())||!/^\d{7,15}$/.test(c.phone.replace(/\D/g,"")))) return {step:1,message:m("راجع رقم تليفون المدرب.","Check the coach phone number.")};
  }
  const count=draft.monthlySessions.trim()===""?null:Number(draft.monthlySessions);
  const price=draft.monthlyPrice.trim()===""?null:Number(draft.monthlyPrice);
  const trial=draft.tryoutPrice.trim()===""?null:Number(draft.tryoutPrice);
  if((count==null)!==(price==null)||(count!=null&&(!Number.isInteger(count)||count<1||count>100))||[price,trial].some(n=>n!=null&&(!Number.isFinite(n)||n<0||n>=100000000))) return {step:2,message:m("اكتب عدد الحصص من 1 لـ100 والسعر مع بعض، أو سيب الاتنين فاضيين. السعر لازم يكون صفر أو أكتر.","Enter both a session count (1–100) and a valid price, or leave both blank. Prices cannot be negative.")};
  if(draft.slots.length>30||draft.slots.some(s=>!Number.isInteger(s.weekday)||s.weekday<0||s.weekday>6||!/^([01]\d|2[0-3]):[0-5]\d$/.test(s.time))) return {step:3,message:m("راجع أيام ومواعيد التدريب.","Check the training days and times.")};
  if(new Set(draft.slots.map(s=>s.weekday+":"+s.time)).size!==draft.slots.length) return {step:3,message:m("في ميعاد متكرر. شيله أو عدّل الوقت.","A training slot is duplicated. Remove it or change its time.")};
  return null;
}
