/** Academy registration keeps a private court draft until founder signup. */
import type { Venue } from "@/lib/types";
import type { OwnerScheduleWindow } from "@/lib/owner-onboarding-schedule";

export type CourtSubmissionDraft = Partial<Venue> & { name: string; sport_name: string };
export type AcademyCourtDraft = {
  name:string; address:string; sportId:string; sportName:string; phone:string;
  country:string; governorate:string; area:string; locationLink:string;
  rentalCost:string; rentalHours:string; courtCount:string; capacity:string; schoolName:string;
  lat:number|null; lng:number|null; photos:string[]; coverUrl:string|null;
  availability:OwnerScheduleWindow[];
};
export type AcademyCourtSection=0|1|2;
export type CourtDraftIssue={section:AcademyCourtSection;field:keyof AcademyCourtDraft;ar:string;en:string};
export function makeAcademyCourtDraft(seed:Partial<AcademyCourtDraft>={}):AcademyCourtDraft {
  return {name:"",address:"",sportId:"",sportName:"",phone:"",country:"",governorate:"",area:"",locationLink:"",rentalCost:"",rentalHours:"1",courtCount:"1",capacity:"",schoolName:"",lat:null,lng:null,photos:[],coverUrl:null,availability:[],...seed};
}
export function academyCourtIssues(draft:AcademyCourtDraft):CourtDraftIssue[] {
  const result:CourtDraftIssue[]=[];
  const fail=(section:AcademyCourtSection,field:keyof AcademyCourtDraft,ar:string,en:string)=>result.push({section,field,ar,en});
  const count=Number(draft.courtCount), price=Number(draft.rentalCost), hours=Number(draft.rentalHours), cap=Number(draft.capacity);
  const validCount=Number.isInteger(count)&&count>=1&&count<=100;
  if(!draft.name.trim()||draft.name.trim().length>150)fail(0,"name","اكتب اسم الملعب (لحد 150 حرف).","Enter a court name (up to 150 characters).");
  if(!draft.sportId||!draft.sportName)fail(0,"sportId","اختار رياضة الملعب.","Choose the court sport.");
  if(!draft.rentalCost.trim()||!Number.isFinite(price)||price<0||price>10000000||Math.abs(price*100-Math.round(price*100))>1e-5)fail(0,"rentalCost","اكتب سعر الساعة بالجنيه بشكل صحيح.","Enter a valid hourly rental rate in EGP.");
  if(!draft.rentalHours.trim()||!Number.isFinite(hours)||hours<=0||hours>24||Math.abs(hours*60-Math.round(hours*60))>1e-6)fail(0,"rentalHours","اكتب مدة إيجار صحيحة لحد 24 ساعة.","Enter a valid rental duration, up to 24 hours.");
  if(!validCount)fail(0,"courtCount","اكتب عدد ملاعب من 1 لـ100.","Enter 1–100 courts.");
  if(draft.capacity.trim()&&(!Number.isInteger(cap)||cap<1||cap>10000))fail(0,"capacity","السعة اختيارية. لو هتكتبها، اختار عدد صحيح من 1 لـ10000.","Capacity is optional. Enter a whole number between 1 and 10,000.");
  if(draft.schoolName.trim().length>150)fail(0,"schoolName","اسم المنشأة لحد 150 حرف.","The facility name is limited to 150 characters.");
  if(![draft.country,draft.governorate,draft.area].every(x=>x.trim()&&x.trim().length<=150))fail(1,"area","اختار البلد والمحافظة والمدينة.","Choose the country, governorate and city.");
  if(!draft.address.trim()||draft.address.trim().length>500)fail(1,"address","اكتب العنوان بالتفصيل (لحد 500 حرف).","Enter the full address (up to 500 characters).");
  let mapValid=false;
  try{const url=new URL(draft.locationLink.trim());mapValid=["http:","https:"].includes(url.protocol)&&!url.username&&!url.password&&!/\s/.test(draft.locationLink.trim())&&draft.locationLink.trim().length<=1000;}catch{}
  if(!mapValid)fail(1,"locationLink","ضيف رابط صحيح للمكان على الخريطة.","Add a valid map link.");
  if(!/^[+()0-9 .-]+$/.test(draft.phone.trim())||!/^\d{7,15}$/.test(draft.phone.replace(/\D/g,""))||draft.phone.trim().length>40)fail(1,"phone","اكتب رقم تواصل صحيح للملعب من 7 لـ15 رقم.","Enter a valid court phone number (7–15 digits).");
  const time=/^([01]\d|2[0-3]):[0-5]\d$/;
  if(!draft.availability.length||!validCount||draft.availability.some(w=>!Number.isInteger(w.weekday)||w.weekday<0||w.weekday>6||!Number.isInteger(w.court_number)||w.court_number<1||w.court_number>count||!time.test(w.start)||!time.test(w.end)||w.start>=w.end))
    fail(2,"availability","ضيف مواعيد العمل، وراجع أرقام الملاعب والأوقات.","Add valid opening hours for the selected courts.");
  if(!draft.photos.length||draft.photos.length>20||draft.photos.some(url=>!/^https?:\/\/[^\s]+$/i.test(url)))fail(2,"photos","ضيف صورة واحدة على الأقل للملعب (حد أقصى 20).","Add at least one court photo (up to 20).");
  return result;
}
export function academyCourtSubmission(draft:AcademyCourtDraft):CourtSubmissionDraft {
  return {
    name:draft.name.trim(),address:draft.address.trim()||null,sport_id:draft.sportId||null,sport_name:draft.sportName,
    contact_phone:draft.phone.trim()||null,country:draft.country.trim(),governorate:draft.governorate.trim(),area:draft.area.trim(),
    location_link:draft.locationLink.trim()||null,school_name:draft.schoolName.trim()||null,capacity:draft.capacity.trim()?Number(draft.capacity):null,
    rental_cost:draft.rentalCost.trim()?Number(draft.rentalCost):null,rental_hours:Number(draft.rentalHours),court_count:Number(draft.courtCount),
    lat:draft.lat,lng:draft.lng,photos:draft.photos,cover_url:draft.coverUrl&&draft.photos.includes(draft.coverUrl)?draft.coverUrl:draft.photos[0]??null,
    court_availability:draft.availability,
  };
}
