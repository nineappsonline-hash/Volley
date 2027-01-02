"use client";
import { AcademyCourtEditor } from "@/components/auth/academy-court-editor";
import { makeAcademyCourtDraft, type AcademyCourtDraft, type CourtSubmissionDraft } from "@/lib/academy-court-draft";
import { missingCourtSubmissionFields } from "@/lib/court-submission";
import { COURT_REVIEW_FIELDS } from "@/lib/court-review";
import { RegistrationStart } from "@/components/analytics/business-analytics";

import { useEffect, useRef, useState, type ComponentProps } from "react";
import styles from "./academy-founder.module.css";
import { validateFounderAccount, type FounderErrors, type FounderField } from "@/lib/academy-signup-validation";
import { matchesVenueSearch, venueLocationNames } from "@/lib/locations";
import Link from "next/link";
import { registrationDestination, authLink } from "@/lib/auth-redirect";
import { useRouter, useSearchParams } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { toast } from "sonner";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CalendarDays,
  Eye,
  EyeOff,
  Search,
  ShieldCheck,
  UsersRound,
  Building2,
  Check,
  LandPlot,
  List,
  Loader2,
  Lock,
  MapPin,
  Plus,
  Rocket,
  Trash2,
  Trophy,
  UserRound,
  Volleyball,
} from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { AppLogo } from "@/components/shared/app-logo";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { PushPrompt } from "@/components/shared/push-prompt";
import { JoinAcademySuggestion } from "@/components/academies/join-academy-suggestion";
import { LocationFields } from "@/components/shared/location-fields";
import { UsernameField } from "@/components/shared/username-field";
import { SPORT_LABEL_KEYS } from "@/lib/sport-labels";
import type { Dict } from "@/lib/i18n/dictionary";
import { cn } from "@/lib/utils";
import { useI18n } from "@/lib/i18n";
import { LanguageToggle } from "@/components/layout/language-toggle";
import { GoogleSignInButton, OrDivider } from "@/components/auth/google-signin-button";
import { useAuth, type SignupVenue } from "@/lib/auth";
import { useCloudflareApplication,applicationRequest } from "@/lib/cloudflare/application-client";

const joinSchema = (t: (k: any) => string) =>
  z
    .object({
      name: z.string().min(1, t("field_required")),
      username: z
        .string()
        .regex(/^[a-z0-9_]{3,20}$/, t("field_username_invalid")),
      gender: z.enum(["male", "female"], { message: t("field_required") }),
      birth_date: z.string().min(1, t("field_required")),
      email: z.string().email(t("field_invalid_email")),
      phone: z.string().trim().min(1, t("field_required")),
      password: z.string().min(6, t("field_min_password")),
      password_confirm: z.string().min(6, t("field_min_password")),
      academy_code: z.string().optional(),
    })
    .refine((d) => d.password === d.password_confirm, {
      message: t("field_password_mismatch"),
      path: ["password_confirm"],
    });

const createSchema = (t: (k: any) => string) =>
  z.object({
    name: z.string().min(1, t("field_required")),
    email: z.string().email(t("field_invalid_email")),
    phone: z.string().trim().min(1, t("field_required")),
    password: z.string().min(6, t("field_min_password")),
    password_confirm: z.string().min(6, t("field_min_password")),
    academy_name: z.string().min(2, t("field_required")),
    sports: z.array(z.string()).min(1, t("field_required")),
  })
    .refine((d) => d.password === d.password_confirm, {
      message: t("field_password_mismatch"),
      path: ["password_confirm"],
    });

type JoinValues = z.infer<ReturnType<typeof joinSchema>>;

type Role = "member" | "tenant";

const SPORTS = (Object.entries(SPORT_LABEL_KEYS) as [string, keyof Dict][]).map(
  ([value, key]) => ({ value, key })
);

/** Set at signup, read once by the dashboard after email confirmation. */
export const SUGGEST_ACADEMY_KEY = "volley:suggest-academy";

const MEMBER_STEPS = [
  { key: "signup_ws_about_you", icon: UserRound },
  { key: "signup_ws_location", icon: MapPin },
  { key: "signup_ws_account", icon: Lock },
] as const;

const WIZARD_STEPS = [
  { key: "signup_ws_basics", icon: Building2 },
  { key: "signup_ws_sports", icon: Trophy },
  { key: "signup_ws_location", icon: MapPin },
  { key: "signup_ws_playgrounds", icon: LandPlot },
  { key: "signup_ws_account", icon: UserRound },
] as const;

interface PoolVenue {
  id: string;
  name: string;
  address: string | null;
  capacity: number | null;
  country: string | null;
  governorate: string | null;
  area: string | null;
  school_name: string | null;
  rental_cost: number | null;
  rental_hours: number | null;
  sport_name: string | null;
}

type NewVenueDraft = {
  editorDraft?: AcademyCourtDraft;
  submission?: CourtSubmissionDraft;
  id?: string;
  name: string;
  address: string;
  capacity: string;
  school_name: string;
  rental_cost: string;
  rental_hours: string;
  fromPool?: boolean;
};

export function SignupForm({allowDesignPreview=false}:{allowDesignPreview?:boolean}={}) {
  const { t, lang } = useI18n();
  const router = useRouter();
  const searchParams = useSearchParams();
  // Server guard is only set by the isolated QA worker; query cannot activate on production.
  const designPreview=allowDesignPreview && searchParams.get("mode")==="tenant" && ["court","editor"].includes(searchParams.get("preview")??"");
  const previewEditor=designPreview && searchParams.get("preview")==="editor";
  const [venueEditor, setVenueEditor] = useState<number | null>(previewEditor?0:null);
  const { signUp } = useAuth();
  const cloudflarePreview = useCloudflareApplication();
  const [loading, setLoading] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [pushPromptOpen, setPushPromptOpen] = useState(false);
  const [suggestOpen, setSuggestOpen] = useState(false);
  const pendingNav = useRef<(() => void) | null>(null);
  const initialMode: Role = searchParams.get("mode") === "tenant" ? "tenant" : "member";
  const [mode, setMode] = useState<Role>(initialMode);
  const [location, setLocation] = useState({
    country: designPreview ? "Egypt" : "",
    governorate: designPreview ? "Cairo" : "",
    city: designPreview ? "New Cairo" : "",
  });
  const [poolVenues, setPoolVenues] = useState<PoolVenue[]>([]);
  const [poolLoaded, setPoolLoaded] = useState(false);
  const [signupVenues, setSignupVenues] = useState<NewVenueDraft[]>(()=>previewEditor?[{name:"",address:"",capacity:"",school_name:"",rental_cost:"",rental_hours:"1",editorDraft:makeAcademyCourtDraft({country:"Egypt",governorate:"Cairo",area:"New Cairo"})}]:[]);
  const [poolPickerOpen, setPoolPickerOpen] = useState(false);
  const [poolSearch, setPoolSearch] = useState("");

  const [academyName, setAcademyName] = useState(designPreview ? "Playza Academy Preview" : "");
  const [sportSearch, setSportSearch] = useState("");
  const [accountErrors, setAccountErrors] = useState<FounderErrors>({});
  const [submitError, setSubmitError] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmation, setShowConfirmation] = useState(false);
  const stepHeading = useRef<HTMLHeadingElement>(null);
  const tenantSubmit = useRef(false);
  const [sports, setSports] = useState<string[]>(designPreview?["Volleyball"]:[]);
  const [account, setAccount] = useState({
    name: "",
    username: "",
    email: "",
    phone: "",
    gender: "",
    birth_date: "",
    password: "",
    password_confirm: "",
  });
  const [step, setStep] = useState(designPreview?3:0);
  const [memberStep, setMemberStep] = useState(0);

  // The academy the visitor picked before being sent here. Signup itself never
  // offers a choice or attaches anyone; it only lets the post-signup
  // suggestion put that academy first.
  const joiningAcademyId = searchParams.get("academy");

  useEffect(() => {
    if(mode!=='tenant')return;
    let stale = false;
    (async () => {
      try {
        if(cloudflarePreview){const data=await applicationRequest<{venues:PoolVenue[]}>("/api/cloudflare/venue-manager?action=pool");if(!stale){setPoolVenues(data.venues);setPoolLoaded(true);}return;}
        const { data } = await createClient()
          .from("venues")
          .select(
            "id, name, address, capacity, country, governorate, area, school_name, rental_hours"
          )
          .is("academy_id", null)
          .is("owner_profile_id", null)
          .order("name");
        if (stale) return;
        const venues = (data ?? []) as PoolVenue[];
        const labels = await createClient().rpc("playground_sport_labels");
        const sportsByVenue = new Map<string, string>(
          (labels.data ?? []).map(
            (row: { venue_id: string; sport_name: string }) => [
              row.venue_id,
              row.sport_name,
            ]
          )
        );
        setPoolVenues(
          venues.map((v) => ({ ...v, sport_name: sportsByVenue.get(v.id) ?? null }))
        );
        setPoolLoaded(true);
      } catch {
        if (!stale) setPoolLoaded(true);
      }
    })();
    return () => {
      stale = true;
    };
  }, [mode,cloudflarePreview]);

  const isTenant = mode === "tenant";
  const ar = lang === "ar";
  const tr = (arabic: string, english: string) => ar ? arabic : english;
  const gotoTenantStep = (next: number) => { if(venueEditor!==null)return; setStep(next); setSubmitError(""); };
  useEffect(() => { if (isTenant && step > 0) stepHeading.current?.focus({ preventScroll: true }); }, [isTenant, step]);

  const joinForm = useForm<JoinValues>({
    resolver: zodResolver(joinSchema(t)),
    defaultValues: { name: "", username: "", gender: "" as JoinValues["gender"], birth_date: "", email: "", phone: "", password: "", password_confirm: "", academy_code: "" },
  });

  const finishSignup = async (
    email: string,
    password: string,
    name: string,
    username: string,
    phone: string | undefined,
    academy?: {
      code?: string;
      newName?: string;
      sports?: string;
      country?: string;
      governorate?: string;
      city?: string;
      gender?: string;
      birth_date?: string;
      venues?: SignupVenue[];
    }
  ) => {
    setLoading(true);
    if (academy?.newName) setSubmitError("");
    try {
      const gameInvite = searchParams.get("gameInvite");
      const destination = academy?.newName ? "/onboarding" : registrationDestination(searchParams.get("redirectedFrom"), gameInvite);
      let session: unknown;
      if (cloudflarePreview) {
        const response = await fetch("/api/cloudflare/register",{
          method:"POST",credentials:"same-origin",headers:{"content-type":"application/json"},
          body:JSON.stringify({email,password,name,username,phone,gender:academy?.gender,birth_date:academy?.birth_date,country:academy?.country,academyCode:academy?.code,...(academy?.newName?{academyMode:true,academy:{name:academy.newName,sports:academy.sports?.split(','),country:academy.country,governorate:academy.governorate,area:academy.city,venues:academy.venues}}:{})}),
        });
        const payload = await response.json();
        if (!response.ok) throw new Error(payload.error ?? "SIGNUP_UNAVAILABLE");
        session = payload.user;
      } else {
        const result = await signUp(email, password, name, username, phone, academy, destination);
        session = result.session;
      }
      if (session) {
        toast.success(t("signup_success"));
        const navigate = () => {
          const target=`/auth/continue?next=${encodeURIComponent(destination)}`;
          if(cloudflarePreview){window.location.replace(target);return;}
          router.push(target);
          router.refresh();
        };
        if ((destination !== "/dashboard" || (cloudflarePreview && academy?.code)) && !academy?.newName) {
          navigate();
        } else if (academy?.newName && cloudflarePreview) {
          navigate();
        } else if (academy?.newName) {
          // Someone opening an academy has no use for an academy suggestion,
          // but they do want to hear about new bookings, so they keep the push
          // prompt on its own.
          pendingNav.current = navigate;
          setPushPromptOpen(true);
        } else {
          // Members see one dialog, not two: the academy suggestion, then the
          // dashboard. Asking for push permission on top of that is too much at
          // the exact moment they have just signed up.
          pendingNav.current = navigate;
          setSuggestOpen(true);
        }
      } else {
        // No session until the email is confirmed, so remember the offer and
        // let the dashboard raise it instead of losing it. Academy owners have
        // no use for it, and a game invite already knows where it is going.
        if (destination === "/dashboard" && !academy?.newName) {
          try {
            localStorage.setItem(SUGGEST_ACADEMY_KEY, joiningAcademyId ?? "1");
          } catch {
            // Private browsing can refuse storage; the offer is simply skipped.
          }
        }
        setConfirming(true);
        toast.info(t("signup_check_email"));
      }
    } catch (error) {
      const code=error instanceof Error?error.message:'';
      if (academy?.newName) {
        const errorCopy: Record<string, string> = {
          ACADEMY_SIGNUP_CONFLICT: tr("الإيميل أو اسم المستخدم مستخدم، أو بيانات الملعب محتاجة تعديل. راجع البيانات وحاول تاني.", "The email or username is already in use, or a court needs review. Check your details and try again."),
          COURT_CLAIM_UNAVAILABLE: tr("الملعب اللي اخترته مبقاش متاح للربط. ارجع لخطوة الملاعب وعدّل الاختيار.", "A selected court is no longer available. Go back to the courts step and update your selection."),
          INVALID_SIGNUP: tr("راجع بيانات حسابك وكلمة السر.", "Check your account details and password."),
          INVALID_PHONE: tr("راجع رقم الموبايل.", "Check your phone number."),
          INVALID_ACADEMY_FIELDS: tr("راجع اسم الأكاديمية والرياضات والموقع.", "Check the academy name, sports and location."),
          INVALID_VENUES: tr("تقدر تضيف لحد 8 ملاعب وقت التسجيل.", "You can add up to 8 courts during registration."),
          ACADEMY_SETUP_TOO_LARGE: tr("الطلب كبير. قلّل عدد الملاعب أو الصور وأضف الباقي بعد التسجيل.", "Your request is too large. Reduce the number of courts or photos and add the rest later."),
          TOO_MANY_ATTEMPTS: tr("محاولات كتير في وقت قصير. استنى شوية وحاول تاني.", "Too many attempts. Wait a little before trying again."),
        };
        setSubmitError(errorCopy[code] || tr("مقدرناش ننشئ الأكاديمية دلوقتي. بياناتك لسه موجودة، حاول تاني.", "We couldn't create the academy right now. Your details are still here; please try again."));
        return;
      }
      toast.error(cloudflarePreview&&code==='INVALID_ACADEMY_CODE'?(lang==='ar'?'كود الأكاديمية غير صالح أو لم يتم اعتماد الأكاديمية بعد.':'Academy code is invalid or the academy has not been approved.'):cloudflarePreview&&code==='ACADEMY_SIGNUP_CONFLICT'?(lang==='ar'?'البريد أو اسم المستخدم مستخدم بالفعل، أو بيانات الملعب تحتاج مراجعة.':'Email or username is already in use, or court details need review.'):t("signup_error"));
    } finally {
      setLoading(false);
    }
  };

  const onJoin = async (values: JoinValues) => {
    if (!location.country.trim()) {
      toast.error(t("field_required"));
      return;
    }
    await finishSignup(values.email, values.password, values.name, values.username, values.phone, {
      code: values.academy_code?.trim() || undefined,
      country: location.country.trim(),
      gender: values.gender,
      birth_date: values.birth_date,
    });
  };

  // Fields each member step owns, so "Next" validates only what is on screen
  // instead of demanding the whole form up front.
  const MEMBER_STEP_FIELDS: (keyof JoinValues)[][] = [
    ["name", "username", "gender", "birth_date"],
    [],
    ["email", "phone", "password", "password_confirm"],
  ];

  const nextMemberStep = async () => {
    if (memberStep === 1 && !location.country.trim()) {
      toast.error(t("field_required"));
      return;
    }
    const fields = MEMBER_STEP_FIELDS[memberStep] ?? [];
    if (fields.length) {
      const valid = await joinForm.trigger(fields, { shouldFocus: true });
      if (!valid) return;
    }
    setMemberStep((s) => Math.min(s + 1, MEMBER_STEPS.length - 1));
  };

  const onCreate = async () => {
    if(designPreview){setSubmitError(tr("دي معاينة للتصميم بس، الطلب مش هيتبعت.","This is a design preview. No application will be submitted."));return;}
    if (!location.country.trim() || !location.governorate.trim() || !location.city.trim()) {
      toast.error(t("field_required"));
      return;
    }

    if (signupVenues.some((v) => !v.name.trim())) {
      toast.error(t("signup_playground_name_required"));
      return;
    }
    if (tenantSubmit.current) return;
    const errors = validateFounderAccount(account, ar, cloudflarePreview);
    setAccountErrors(errors);
    const firstError = Object.keys(errors)[0] as FounderField | undefined;
    if (firstError) {
      document.getElementById(firstError === "username" ? "username" : `founder-${firstError}`)?.focus();
      return;
    }
    const parsed = createSchema(t).safeParse({
      name: account.name.trim(),
      email: account.email.trim(),
      phone: account.phone.trim(),
      password: account.password,
      password_confirm: account.password_confirm,
      academy_name: academyName,
      sports,
    });
    if (!parsed.success) {
      setSubmitError(parsed.error.issues[0]?.message ?? t("common_error"));
      return;
    }
    const venues: SignupVenue[] = signupVenues.map((v) => ({
      ...v.submission,
      sport: v.submission?.sport_name,
      contact_phone: v.submission?.contact_phone || account.phone.trim(),
      ...(v.id ? { id: v.id } : {}),
      name: v.name.trim(),
      address: v.address.trim() || null,
      capacity: v.capacity.trim() !== "" ? Number(v.capacity) : null,
      school_name: v.school_name.trim() || null,
      rental_cost: v.rental_cost.trim() !== "" ? Number(v.rental_cost) : null,
      rental_hours:
        v.rental_hours.trim() !== "" ? Number(v.rental_hours) : 1,
    }));
    for (const [index, venue] of venues.entries()) {
      if ("id" in venue && venue.id) continue;
      const missing = missingCourtSubmissionFields({ ...signupVenues[index].submission, ...venue, sport: undefined });
      if (missing.length) { toast.error(`${lang === "ar" ? "الملعب" : "Court"} ${index + 1}: ${missing.map(field => COURT_REVIEW_FIELDS[field][lang === "ar" ? "ar" : "en"]).join(" · ")}`); setStep(3); setVenueEditor(index); return; }
    }
    tenantSubmit.current = true;
    try { await finishSignup(account.email.trim(), account.password, account.name.trim(), account.username, account.phone.trim(), {
      newName: academyName.trim(),
      sports: sports.join(","),
      country: location.country.trim(),
      governorate: location.governorate.trim(),
      city: location.city.trim(),
      gender: account.gender,
      birth_date: account.birth_date,
      venues,
    }); } finally { tenantSubmit.current = false; }
  };

  const addNewVenueDraft = () => {
    if (signupVenues.length >= 8) return;
    setVenueEditor(signupVenues.length);
    setSignupVenues((vs) => [...vs, { id: undefined, name: "", address: "", capacity: "", school_name: "", rental_cost: "", rental_hours: "1", editorDraft:makeAcademyCourtDraft({country:location.country,governorate:location.governorate,area:location.city}) }]);
  };
  const addPoolVenueDraft = (v: PoolVenue) =>
    setSignupVenues((vs) => vs.length >= 8 || vs.some(row => row.id === v.id) ? vs : [
      ...vs,
      {
        id: v.id,
        fromPool: true,
        name: v.name,
        address: v.address ?? "",
        capacity: v.capacity != null ? String(v.capacity) : "",
        school_name: v.school_name ?? "",
        rental_cost: v.rental_cost != null ? String(v.rental_cost) : "",
        rental_hours: v.rental_hours != null ? String(v.rental_hours) : "1",
      },
    ]);
  const setSignupVenue = (i: number, patch: Partial<NewVenueDraft>) =>
    setSignupVenues((vs) => vs.map((v, idx) => (idx === i ? { ...v, ...patch } : v)));
  const removeSignupVenue = (i: number) =>
    setSignupVenues((vs) => vs.filter((_, idx) => idx !== i));
  const takenPoolIds = new Set(signupVenues.map((v) => v.id).filter((id): id is string => !!id));
  const matchingPoolVenues = poolVenues.filter(
    (v) => v.sport_name == null || sports.includes(v.sport_name)
  );
  const claimablePoolVenues = matchingPoolVenues.filter(v=>!takenPoolIds.has(v.id));
  const availablePoolVenues = claimablePoolVenues.filter(
    (v) =>
      !takenPoolIds.has(v.id) &&
      matchesVenueSearch(v, poolSearch)
  );

  const setAccountField = (k: FounderField, v: string) => {
    setAccount((a) => ({ ...a, [k]: v }));
    setAccountErrors((errors) => ({ ...errors, [k]: undefined, ...(k === "password" ? {password_confirm: undefined} : {}) }));
    setSubmitError("");
  };
  const draftReady = (v: NewVenueDraft) => v.fromPool || (!!v.submission?.sport_name && missingCourtSubmissionFields(v.submission).length === 0);
  const courtDraft = venueEditor!==null ? signupVenues[venueEditor] : undefined;
  const editorActive = !!(isTenant && step===3 && courtDraft && !courtDraft.fromPool);
  const draftEditorValue=()=>courtDraft?.editorDraft??makeAcademyCourtDraft({name:courtDraft?.name??"",address:courtDraft?.address??"",country:courtDraft?.submission?.country||location.country,governorate:courtDraft?.submission?.governorate||location.governorate,area:courtDraft?.submission?.area||location.city,phone:courtDraft?.submission?.contact_phone||account.phone,locationLink:courtDraft?.submission?.location_link||"",sportId:courtDraft?.submission?.sport_id||"",sportName:courtDraft?.submission?.sport_name||"",rentalCost:courtDraft?.rental_cost??"",rentalHours:courtDraft?.rental_hours??"1",schoolName:courtDraft?.school_name??"",capacity:courtDraft?.capacity??"",courtCount:String(courtDraft?.submission?.court_count??1),photos:courtDraft?.submission?.photos??[],coverUrl:courtDraft?.submission?.cover_url??null,availability:courtDraft?.submission?.court_availability??[],lat:courtDraft?.submission?.lat??null,lng:courtDraft?.submission?.lng??null});
  const selectedSports = SPORTS.filter(s => sports.includes(s.value));
  const visibleSports = SPORTS.filter(s => !sportSearch.trim() || [s.value, t(s.key)].some(label => label.toLocaleLowerCase().includes(sportSearch.trim().toLocaleLowerCase())));

  const founderTextField = (field: "name"|"email"|"phone"|"birth_date", label: string, props: ComponentProps<typeof Input>) => <div className={styles.field}>
    <label htmlFor={`founder-${field}`}>{label}</label>
    <Input {...props} id={`founder-${field}`} value={account[field]} onChange={e=>setAccountField(field,e.target.value)}
      aria-invalid={!!accountErrors[field]} aria-describedby={accountErrors[field]?`founder-${field}-error`:undefined}/>
    {accountErrors[field] && <p id={`founder-${field}-error`} className={styles.error} role="alert">{accountErrors[field]}</p>}
  </div>;
  const founderPasswordField = (field:"password"|"password_confirm",label:string,shown:boolean,toggle:()=>void) => <div className={styles.field}>
    <label htmlFor={`founder-${field}`}>{label}</label>
    <div className={styles.password}><Input id={`founder-${field}`} type={shown?"text":"password"} dir="ltr" autoComplete="new-password" value={account[field]}
      onChange={e=>setAccountField(field,e.target.value)} aria-invalid={!!accountErrors[field]} aria-describedby={accountErrors[field]?`founder-${field}-error`:undefined}/>
      <button type="button" onClick={toggle} aria-label={shown?tr("إخفاء "+label,"Hide "+label):tr("إظهار "+label,"Show "+label)} aria-pressed={shown}>{shown?<EyeOff aria-hidden="true"/>:<Eye aria-hidden="true"/>}</button>
    </div>
    {accountErrors[field] && <p id={`founder-${field}-error`} className={styles.error} role="alert">{accountErrors[field]}</p>}
  </div>;
  const canContinue =
    step === 0
      ? academyName.trim().length >= 2 && academyName.trim().length <= 60
      : step === 1
        ? sports.length > 0
        : step === 2
          ? !!(location.country.trim() && location.governorate.trim() && location.city.trim())
          : step === 3
            ? signupVenues.every(draftReady)
            : true;

  const stepTitle = (key: string) => {
    switch (key) {
      case "signup_ws_basics":
        return t("signup_ws_basics_title");
      case "signup_ws_sports":
        return t("signup_ws_sports_title");
      case "signup_ws_location":
        return t("signup_ws_location_title");
      case "signup_ws_playgrounds":
        return t("signup_ws_playgrounds_title");
      default:
        return t("signup_ws_account_title");
    }
  };

  return (
    <main className={cn("arena-auth pwa-pad-top relative flex min-h-screen overflow-hidden bg-background px-6",isTenant && styles.root)} dir={ar ? "rtl" : "ltr"}>
      {isTenant && !designPreview && <RegistrationStart event="academy_owner_registration_started" />}
      <div className="absolute end-4 top-4">
        <LanguageToggle />
      </div>

      <div className={cn("relative mx-auto my-auto w-full py-16", isTenant ? styles.shell : "max-w-md")}>
        {isTenant && <aside className={styles.intro} aria-label={tr("رحلة إنشاء الأكاديمية","Academy registration overview")}>
          <div className={styles.hero}>
            <span className={styles.eyebrow}>{tr("مساحة أصحاب الأكاديميات","Built for academy owners")}</span>
            <p className={styles.heroTitle}>{tr("أكاديميتك.\nإدارة أسهل.","Your academy.\nOne workspace.")}</p>
            <p className={styles.heroText}>{tr("ابدأ من هنا. تابع التدريب والاشتراكات من مساحة واحدة.","Start here. Manage training and subscriptions in one workspace.")}</p>
          </div>
          <div className={styles.benefits}>
            <div className={styles.benefit}><UsersRound aria-hidden="true"/>{tr("اللاعبين والاشتراكات","Players and subscriptions")}</div>
            <div className={styles.benefit}><CalendarDays aria-hidden="true"/>{tr("مواعيد التدريب والحضور","Training schedule and attendance")}</div>
          </div>
          <div className={styles.overview}>
            <h2>{tr("ملخص أكاديميتك","Your academy at a glance")}</h2>
            <p className={styles.summaryName}>{academyName.trim() || tr("اسم أكاديميتك","Your academy name")}</p>
            {!!sports.length && <div className={styles.summaryItem}><Trophy aria-hidden="true"/><span>{selectedSports.map(s=>t(s.key)).join(" · ")}</span></div>}
            {!!location.country && <div className={styles.summaryItem}><MapPin aria-hidden="true"/><span>{venueLocationNames({country:location.country,governorate:location.governorate,area:location.city},lang).join(" · ")}</span></div>}
            <div className={styles.summaryItem}><LandPlot aria-hidden="true"/><span>{signupVenues.length ? tr(`${signupVenues.length} ملعب في الطلب`,`${signupVenues.length} court(s) in your request`) : tr("تقدر تضيف الملاعب بعد التسجيل","Add courts after registration if you like")}</span></div>
            <p className={styles.summaryText}>{tr("أكاديميتك بتفضل خاصة لحد ما إدارة Playza تراجع طلب النشر.","Your academy stays private until Playza reviews your listing.")}</p>
          </div>
        </aside>}
        <div className={isTenant ? styles.formColumn : undefined}>
        <div className={cn("mb-6 grid grid-cols-3 gap-1 rounded-xl bg-muted p-1",isTenant && styles.roles)}>
          {(["member", "tenant", "owner"] as const).map((r) => (
            <button
              key={r}
              type="button"
              disabled={editorActive || loading || designPreview}
              onClick={() => {r==="owner"?router.push("/signup/owner"):setMode(r);}}
              aria-pressed={r === "owner" ? false : mode === r}
              className={cn(
                "rounded-lg px-3 py-2 text-sm font-semibold transition-all",
                r !== "owner" && mode === r
                  ? "bg-background text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              {r === "member" ? t("auth_role_member") : r === "tenant" ? t("auth_role_tenant") : t("auth_role_owner")}
            </button>
          ))}
        </div>

        {isTenant ? <>
          {designPreview&&<p role="status" className={styles.previewNotice}><ShieldCheck aria-hidden="true"/>{tr("معاينة التصميم فقط · مفيش تسجيل أو رفع صور حقيقي","Design preview only · no account or photo uploads")}</p>}
          <div className={styles.heading}>
            <div><h1>{t("signup_tenant_title")}</h1><p>{tr("أنشئ حساب إدارتك وابدأ إعداد الأكاديمية.","Create your owner account and start setting up.")}</p></div>
            <AppLogo className="w-32 shrink-0"/>
          </div>
          <p className={styles.trial}><ShieldCheck aria-hidden="true"/>{t("signup_trial_info")}</p>
          <nav className={styles.stepper} aria-label={tr("خطوات التسجيل","Registration progress")}>
            {WIZARD_STEPS.map((item,i) => <button key={item.key} type="button"
              data-state={i < step ? "done" : i === step ? "current" : "future"}
              aria-current={i===step ? "step" : undefined} disabled={i>=step || loading || editorActive}
              onClick={()=>gotoTenantStep(i)}>
              <span className={styles.stepNumber}>{i<step?<Check aria-hidden="true"/>:String(i+1).padStart(2,"0")}</span><span className={i===step?styles.current:undefined}>{t(item.key)}</span>
            </button>)}
          </nav>
        </> : <div className="mb-6 flex flex-col items-center gap-3 text-center">
          <AppLogo className="w-36" />
          <h1 className="text-2xl font-extrabold">{t("signup_title")}</h1>
          <p className="text-sm text-muted-foreground">{t("signup_subtitle")}</p>
        </div>}

        <Card className={cn("rounded-lg border-[#367568] shadow-none",isTenant && styles.surface)}>
          <CardContent className={cn("p-6",isTenant && styles.surfaceInner)}>
            {isTenant ? (
              <section key={step} className={cn(styles.formPanel,"animate-fade-in-up")} aria-labelledby={editorActive?"academy-court-heading":"academy-step-heading"}>
                {!editorActive && <header className={styles.panelHeader}>
                  <span className={styles.stepLabel}>{tr(`الخطوة ${step+1} من 5`,`STEP ${step+1} OF 5`)} · {step === 3 ? tr("اختياري","Optional") : t(WIZARD_STEPS[step].key)}</span>
                  <h2 ref={stepHeading} tabIndex={-1} id="academy-step-heading">{stepTitle(WIZARD_STEPS[step].key)}</h2>
                  <p>{step === 0 ? t("signup_ws_basics_hint") : step === 1 ? t("signup_ws_sports_hint") : step === 2 ? t("signup_ws_location_hint") : step === 3 ? tr("اختار ملعب موجود واطلب ربطه، أو جهّز ملعب جديد للمراجعة. تقدر تكمل من غير ملاعب.","Request a link to an existing court, or prepare a new one for review. You can also continue without a court.") : tr("الحساب ده هو اللي هتدير منه الأكاديمية. بياناتك الشخصية مش جزء من صفحة الأكاديمية العامة.","This is the account you'll use to manage your academy. Your personal details aren't part of its public listing.")}</p>
                </header>}
                {step === 0 && <div className={styles.field}>
                  <label htmlFor="academy-name">{t("signup_new_academy_name")}</label>
                  <Input id="academy-name" autoComplete="organization" maxLength={60} value={academyName}
                    placeholder={tr("مثال: أكاديمية الأبطال","e.g. Champions Academy")}
                    onChange={e=>setAcademyName(e.target.value)}
                    onKeyDown={e=>{if(e.key==="Enter"){e.preventDefault();if(canContinue)gotoTenantStep(1);}}}/>
                  <p className={styles.hint}>{tr("هتقدر تعدّل الاسم من الإعدادات بعد التسجيل.","You can edit the name from Settings after registration.")} · {academyName.length}/60</p>
                </div>}
                {step === 1 && <>
                  <div className={styles.sportSearch}><Search aria-hidden="true"/><Input aria-label={tr("ابحث عن رياضة","Search sports")} placeholder={tr("ابحث عن رياضة…","Find a sport…")} value={sportSearch} onChange={e=>setSportSearch(e.target.value)}/></div>
                  <div className={styles.sportMeta}><strong role="status">{tr(`تم اختيار ${sports.length} رياضة`,`${sports.length} selected`)}</strong><span>{tr("تقدر تختار أكتر من رياضة","Choose as many as you offer")}</span></div>
                  <div className={styles.sportsGrid}>
                    {visibleSports.map(s=>{ const active=sports.includes(s.value); return <button key={s.value} type="button" aria-pressed={active} data-selected={active} className={styles.sport}
                      onClick={()=>setSports(prev=>active?prev.filter(v=>v!==s.value):[...prev,s.value])}>
                      {active ? <Check aria-hidden="true"/> : <Trophy aria-hidden="true"/>}<span>{t(s.key)}</span>
                    </button>; })}
                    {!visibleSports.length && <p className={styles.hint}>{tr("مفيش رياضات مطابقة.","No matching sports.")}</p>}
                  </div>
                  <p className={styles.hint}>{t("signup_sports_hint")}</p>
                </>}
                {step === 2 && <LocationFields country={location.country} governorate={location.governorate} city={location.city}
                  onCountryChange={v=>setLocation(l=>({...l,country:v}))}
                  onGovernorateChange={v=>setLocation(l=>({...l,governorate:v}))}
                  onCityChange={v=>setLocation(l=>({...l,city:v}))}/>}
                {step===3 && editorActive && courtDraft && venueEditor!==null ? <AcademyCourtEditor
                  key={`academy-court-${venueEditor}`}
                  draft={draftEditorValue()}
                  academySports={sports}
                  designPreview={designPreview}
                  onChange={draft=>setSignupVenue(venueEditor,{editorDraft:draft,submission:undefined,name:draft.name,address:draft.address,capacity:draft.capacity,school_name:draft.schoolName,rental_cost:draft.rentalCost,rental_hours:draft.rentalHours})}
                  onBack={()=>setVenueEditor(null)}
                  onDone={details=>{setSignupVenue(venueEditor,{submission:details,name:details.name,address:details.address??"",capacity:details.capacity==null?"":String(details.capacity),school_name:details.school_name??"",rental_cost:String(details.rental_cost??""),rental_hours:String(details.rental_hours??1)});setVenueEditor(null);setSubmitError("");}}
                /> : step === 3 && <>
                  <div className={styles.courtPaths}>
                    <button type="button" className={styles.newCourtPath} disabled={signupVenues.length>=8} onClick={addNewVenueDraft}>
                      <span className={styles.pathIcon}><Plus aria-hidden="true"/></span><span><strong>{tr("ملعب مش موجود على بلايزا؟ ضيفه للمراجعة","Court isn't listed on Playza? Add it for review")}</strong><small>{tr("حتى لو الأكاديمية بتتمرن في ملعب مش ملكها. اكتب بياناته ومواعيده وصوره.","Even if your academy trains there without owning it. Add its details, hours and photos.")}</small></span><ArrowLeft className="ltr:rotate-180" aria-hidden="true"/>
                    </button>
                    <button type="button" className={styles.existingCourtPath} disabled={signupVenues.length>=8 || (poolLoaded&&claimablePoolVenues.length===0)} onClick={()=>{setPoolSearch("");setPoolPickerOpen(true);}}>
                      <span className={styles.pathIcon}><List aria-hidden="true"/></span><span><strong>{tr("اختار ملعب موجود","Choose an existing court")}</strong><small>{poolLoaded ? tr(`${claimablePoolVenues.length} ملعب مناسب للرياضات المختارة. الربط بعد المراجعة.`,`${claimablePoolVenues.length} court(s) match your sports. Linking requires review.`) : tr("جاري تحميل الملاعب…","Loading courts…")}</small></span><ArrowLeft className="ltr:rotate-180" aria-hidden="true"/>
                    </button>
                  </div>
                  {!signupVenues.length&&<div className={styles.courtsEmpty}><LandPlot aria-hidden="true"/><p>{tr("لسه مفيش ملاعب في الطلب. اختيار أو إضافة ملعب اختياري، وتقدر تكمل دلوقتي وتضيفه بعدين.","No courts in your request yet. You can add or link a court now, or continue and add it later.")}</p></div>}
                  <div className="grid gap-3">
                    {signupVenues.map((v,i)=> <article className={styles.venueCard} key={v.id??`new-${i}`}>
                      <LandPlot aria-hidden="true"/><div className="min-w-0 flex-1"><strong>{v.name || tr("ملعب جديد","New court")}</strong><p>{v.fromPool?tr("طلب ربط · في انتظار المراجعة","Link request · approval required"):draftReady(v)?tr("بيانات مكتملة · للمراجعة","Details complete · for review"):tr("مسودة · كمّل بيانات الملعب","Draft · finish court details")}</p>{v.address && <p>{v.address}</p>}</div>
                      <div className={styles.venueActions}>
                        {!v.fromPool && <Button type="button" variant="outline" size="sm" onClick={()=>setVenueEditor(i)}>{draftReady(v)?tr("تعديل","Edit"):tr("استكمال","Complete")}</Button>}
                        <Button type="button" variant="ghost" size="icon" aria-label={tr(`إزالة ${v.name||"الملعب"}`,`Remove ${v.name||"court"}`)} onClick={()=>removeSignupVenue(i)}><Trash2 aria-hidden="true" className="text-destructive"/></Button>
                      </div>
                    </article>)}
                  </div>
                  {signupVenues.some(v=>!draftReady(v))&&<p role="status" className={styles.error}>{tr("كمّل المسودة أو شيلها عشان تقدر تتابع.","Complete or remove each unfinished draft to continue.")}</p>}
                  <p className={styles.hint}>{tr("حتى 8 ملاعب في الطلب. الإضافة أو الربط مش معناهم نشر أو موافقة تلقائية.","Up to 8 courts per application. Adding or linking a court does not imply automatic approval or publication.")} · {signupVenues.length}/8</p>
                </>}
                {step === 4 && <>
                  <div className={styles.review}>
                    <strong>{academyName.trim()}</strong>
                    <p>{selectedSports.map(s=>t(s.key)).join(" · ")} · {venueLocationNames({country:location.country,governorate:location.governorate,area:location.city},lang).join(" · ")}</p>
                    {!!signupVenues.length && <p>{tr("الملاعب في الطلب:","Courts in this request:")} {signupVenues.map(v=>v.name).join(" · ")}</p>}
                    <p>{tr("بعد إنشاء الحساب تقدر تضيف الصور والمدربين والأسعار والجدول. النشر العام وربط الملاعب محتاجين موافقة الإدارة.","After signup, set up photos, coaches, pricing and schedule. Publishing and court links require platform approval.")}</p>
                  </div>
                  <form id="founder-account-form" noValidate onSubmit={e=>{e.preventDefault();void onCreate();}} className="grid gap-4">
                    {founderTextField("name",t("signup_name"),{autoComplete:"name",maxLength:100})}
                    <div><UsernameField value={account.username} onChange={v=>setAccountField("username",v)}/>{accountErrors.username&&<p className={styles.error} role="alert">{accountErrors.username}</p>}</div>
                    <div className={styles.formGrid}>
                      {founderTextField("email",t("login_email"),{type:"email",dir:"ltr",autoComplete:"email",maxLength:254})}
                      {founderTextField("phone",t("signup_phone"),{type:"tel",dir:"ltr",autoComplete:"tel",maxLength:40})}
                      <div className={styles.field}>
                        <label htmlFor="founder-gender">{t("profile_gender")}</label>
                        <Select value={account.gender} onValueChange={v=>setAccountField("gender",v)}>
                          <SelectTrigger id="founder-gender" aria-invalid={!!accountErrors.gender} aria-describedby={accountErrors.gender?"founder-gender-error":undefined}><SelectValue placeholder={tr("اختار النوع","Select gender")}/></SelectTrigger>
                          <SelectContent><SelectItem value="male">{t("games_gender_male")}</SelectItem><SelectItem value="female">{t("games_gender_female")}</SelectItem></SelectContent>
                        </Select>
                        {accountErrors.gender&&<p className={styles.error} id="founder-gender-error" role="alert">{accountErrors.gender}</p>}
                      </div>
                      {founderTextField("birth_date",t("profile_birth_date"),{type:"date",dir:"ltr",autoComplete:"bday",min:"1900-01-01",max:new Date().toISOString().slice(0,10)})}
                      {founderPasswordField("password",t("login_password"),showPassword,()=>setShowPassword(v=>!v))}
                      {founderPasswordField("password_confirm",t("signup_confirm_password"),showConfirmation,()=>setShowConfirmation(v=>!v))}
                    </div>
                    <p className={styles.hint}>{cloudflarePreview ? tr("كلمة السر 8 حروف على الأقل.","Use at least 8 password characters.") : t("field_min_password")}</p>
                  </form>
                </>}
                {submitError && <p role="alert" className={styles.errorBanner}><AlertCircle aria-hidden="true"/>{submitError}</p>}
                {!editorActive && <div className={styles.actions}>
                  <Button type="button" variant="outline" disabled={step===0||loading} onClick={()=>gotoTenantStep(step-1)}><ArrowLeft aria-hidden="true" className="rtl:rotate-180"/>{t("common_back")}</Button>
                  {step===4 ? <Button type="submit" form="founder-account-form" disabled={loading||designPreview}>{loading?<Loader2 aria-hidden="true" className="animate-spin"/>:<Rocket aria-hidden="true"/>}{designPreview?tr("معاينة فقط","Preview only"):loading?t("signup_loading"):t("signup_ws_create")}</Button> :
                    <Button type="button" disabled={!canContinue||loading} onClick={()=>gotoTenantStep(step+1)}>
                      {step===3&&!signupVenues.length?t("signup_ws_skip_playgrounds"):t("signup_ws_continue")}<ArrowRight aria-hidden="true" className="rtl:rotate-180"/>
                    </Button>}
                </div>}
              </section>
            ) : (
              <>
                <GoogleSignInButton className="w-full" destination={registrationDestination(searchParams.get("redirectedFrom"), searchParams.get("gameInvite"))} />
                <div className="my-4">
                  <OrDivider />
                </div>
                <div className="mb-4 flex items-center" aria-hidden="true">
                  {MEMBER_STEPS.map((s, i) => (
                    <div
                      key={s.key}
                      className={cn("flex items-center", i < MEMBER_STEPS.length - 1 && "flex-1")}
                    >
                      <div className="flex flex-col items-center gap-1">
                        <div
                          className={cn(
                            "flex h-8 w-8 items-center justify-center rounded-full border-2 transition-all",
                            i < memberStep
                              ? "border-primary bg-primary text-primary-foreground"
                              : i === memberStep
                                ? "border-primary bg-background text-primary"
                                : "border-muted bg-background text-muted-foreground"
                          )}
                        >
                          {i < memberStep ? <Check className="h-4 w-4" /> : <s.icon className="h-4 w-4" />}
                        </div>
                        <p className={cn("text-[10px] font-medium", i <= memberStep ? "text-foreground" : "text-muted-foreground")}>
                          {t(s.key)}
                        </p>
                      </div>
                      {i < MEMBER_STEPS.length - 1 && (
                        <div className={cn("mx-2 h-0.5 flex-1 rounded-full", i < memberStep ? "bg-primary" : "bg-muted")} />
                      )}
                    </div>
                  ))}
                </div>
                <Form {...joinForm}>
                <form onSubmit={joinForm.handleSubmit(onJoin)} className="space-y-4">
                  <p className="sr-only" aria-live="polite">
                    {t(MEMBER_STEPS[memberStep].key)}
                  </p>
                  <div key={memberStep} className="animate-fade-in-up space-y-4">
                  {memberStep === 0 && (
                    <>
                  <FormField
                    control={joinForm.control}
                    name="name"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{t("signup_name")}</FormLabel>
                        <FormControl>
                          <Input autoComplete="name" {...field} />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <FormField
                    control={joinForm.control}
                    name="username"
                    render={({ field }) => (
                      <FormItem>
                        <FormControl>
                          <UsernameField
                            value={field.value}
                            onChange={field.onChange}
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <div className="grid grid-cols-2 gap-4">
                    <FormField
                      control={joinForm.control}
                      name="gender"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>{t("profile_gender")}</FormLabel>
                          <Select
                            value={field.value}
                            onValueChange={field.onChange}
                          >
                            <FormControl>
                              <SelectTrigger aria-label={t("profile_gender")}>
                                <SelectValue />
                              </SelectTrigger>
                            </FormControl>
                            <SelectContent>
                              <SelectItem value="male">
                                {t("games_gender_male")}
                              </SelectItem>
                              <SelectItem value="female">
                                {t("games_gender_female")}
                              </SelectItem>
                            </SelectContent>
                          </Select>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                    <FormField
                      control={joinForm.control}
                      name="birth_date"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>{t("profile_birth_date")}</FormLabel>
                          <FormControl>
                            <Input
                              type="date"
                              dir="ltr"
                              max={new Date().toISOString().slice(0, 10)}
                              {...field}
                            />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  </div>
                    </>
                  )}
                  {memberStep === 1 && (
                    <LocationFields
                      country={location.country}
                      governorate={location.governorate}
                      city={location.city}
                      onCountryChange={(v) =>
                        setLocation((l) => ({ ...l, country: v }))
                      }
                      onGovernorateChange={(v) =>
                        setLocation((l) => ({ ...l, governorate: v }))
                      }
                      onCityChange={(v) =>
                        setLocation((l) => ({ ...l, city: v }))
                      }
                    />
                  )}
                  {memberStep === 2 && (
                    <>
                  <FormField
                    control={joinForm.control}
                    name="email"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{t("login_email")}</FormLabel>
                        <FormControl>
                          <Input type="email" dir="ltr" autoComplete="email" {...field} />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <div className="grid grid-cols-2 gap-4">
                    <FormField
                      control={joinForm.control}
                      name="phone"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>{t("signup_phone")}</FormLabel>
                          <FormControl>
                            <Input dir="ltr" {...field} />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                    <FormField
                      control={joinForm.control}
                      name="password"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>{t("login_password")}</FormLabel>
                          <FormControl>
                            <Input
                              type="password"
                              dir="ltr"
                              autoComplete="new-password"
                              {...field}
                            />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  </div>
                  <FormField
                    control={joinForm.control}
                    name="password_confirm"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{t("signup_confirm_password")}</FormLabel>
                        <FormControl>
                          <Input
                            type="password"
                            dir="ltr"
                            autoComplete="new-password"
                            {...field}
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <FormField control={joinForm.control} name="academy_code" render={({field})=><FormItem><FormLabel>{t("signup_academy_code")} ({lang==='ar'?'اختياري':'optional'})</FormLabel><FormControl><Input dir="ltr" maxLength={100} placeholder={t("signup_academy_code_hint")} {...field}/></FormControl><FormMessage/></FormItem>}/><p className="text-xs text-muted-foreground">{t("signup_academy_code_optional")}</p>
                    </>
                  )}
                  </div>
                  <div className="flex items-center justify-between gap-2 pt-2">
                    {memberStep > 0 ? (
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => setMemberStep((s) => s - 1)}
                      >
                        {t("signup_step_back")}
                      </Button>
                    ) : (
                      <span />
                    )}
                    {memberStep < MEMBER_STEPS.length - 1 ? (
                      <Button type="button" onClick={nextMemberStep}>
                        {t("signup_step_next")}
                        <ArrowRight className="h-4 w-4 rtl:rotate-180" />
                      </Button>
                    ) : (
                      <Button type="submit" disabled={loading}>
                        {loading && <Loader2 className="animate-spin" />}
                        {loading ? t("signup_loading") : t("signup_button")}
                      </Button>
                    )}
                  </div>
                </form>
              </Form>
                <div className="mt-10 border-t border-border/60 pt-6">
                  <Button type="button" onClick={() => setMode("tenant")} variant="outline" className="group h-auto min-h-14 w-full justify-start gap-3 whitespace-normal rounded-xl border-border bg-gradient-to-br from-card to-background px-4 py-3 text-start text-brand-950 shadow-sm transition-colors hover:border-brand-600/40 hover:bg-accent hover:text-brand-950 ">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand-700/10 text-brand-700 "><Building2 className="h-[18px] w-[18px]" aria-hidden="true" /></span>
                    <span className="flex-1 text-sm font-semibold">{t("signup_register_academy")}</span>
                    <ArrowRight className="h-4 w-4 shrink-0 text-brand-700/70 rtl:rotate-180" aria-hidden="true" />
                  </Button>
                  <p className="mx-auto mt-3 max-w-xs text-center text-xs leading-relaxed text-muted-foreground">{t("signup_register_academy_hint")}</p>
                </div>
              </>
            )}

            {confirming && (
              <p className="mt-4 rounded-md bg-interactive-50 p-3 text-center text-sm text-info-ink ">
                {t("signup_check_email")}
              </p>
            )}
            <p className="mt-4 text-center text-sm text-muted-foreground">
              {t("signup_have_account")}{" "}
              <Link
                href={authLink("/login", registrationDestination(searchParams.get("redirectedFrom"), searchParams.get("gameInvite")))}
                className="font-medium text-primary hover:underline"
              >
                {t("signup_login_link")}
              </Link>
            </p>
            <p className="mt-2 text-center text-sm">
              <Link
                href="/signup/owner"
                className="font-medium text-primary hover:underline"
              >
                {t("owner_signup_link")} →
              </Link>
            </p>
          </CardContent>
        </Card>
        </div>

        <Dialog open={poolPickerOpen} onOpenChange={setPoolPickerOpen}>
          <DialogContent className="max-h-[80vh] max-w-lg overflow-y-auto">
            <DialogHeader>
              <DialogTitle>{t("signup_playground_picker_title")}</DialogTitle>
              <DialogDescription>
                {tr("اختار ملعب من الملاعب المتاحة، وطلب الربط هيتراجع قبل تفعيله.","Choose an available court. Your link request will be reviewed before it is activated.")}
              </DialogDescription>
            </DialogHeader>
            <Input
              className="mb-3"
              placeholder={t("signup_playground_picker_search")}
              value={poolSearch}
              onChange={(e) => setPoolSearch(e.target.value)}
            />
            <div className="space-y-2">
              {availablePoolVenues.length === 0 && (
                <p className="py-6 text-center text-sm text-muted-foreground">
                  {t("signup_playground_picker_empty")}
                </p>
              )}
              {availablePoolVenues.map((v) => (
                <div
                  key={v.id}
                  className="flex items-center justify-between gap-3 rounded-lg border p-3"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{v.name}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      {[...venueLocationNames(v,lang), v.address].filter(Boolean).join(" · ") || v.name}
                    </p>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => { addPoolVenueDraft(v); setPoolPickerOpen(false); }}
                  >
                    {t("signup_playground_picker_add")}
                  </Button>
                </div>
              ))}
            </div>
          </DialogContent>
        </Dialog>

      <JoinAcademySuggestion
        open={suggestOpen}
        onOpenChange={setSuggestOpen}
        memberName={joinForm.getValues("name")}
        highlightAcademyId={joiningAcademyId}
        onDone={() => {
          try {
            localStorage.removeItem(SUGGEST_ACADEMY_KEY);
          } catch {
            // Nothing to clean up if storage is unavailable.
          }
          if (pendingNav.current) {
            const go = pendingNav.current;
            pendingNav.current = null;
            go();
          }
        }}
      />
      <PushPrompt
        open={pushPromptOpen}
        onOpenChange={(o) => {
          setPushPromptOpen(o);
          if (!o && pendingNav.current) {
            const nav = pendingNav.current;
            pendingNav.current = null;
            nav();
          }
        }}
      />
      </div>
    </main>
  );
}