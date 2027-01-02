"use client";

import { uploadSignupCourtPhoto } from "@/lib/court-photo-upload";
import { missingCourtSubmissionFields } from "@/lib/court-submission";
import { COURT_REVIEW_FIELDS } from "@/lib/court-review";
import { useEffect, useRef, useState } from "react";
import { RegistrationStart } from "@/components/analytics/business-analytics";
import { rememberOwnerVenueSubmission } from "@/lib/analytics/registrations";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { useMutation } from "@tanstack/react-query";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ImagePlus,
  LandPlot,
  List,
  Loader2,
  Plus,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { AppLogo } from "@/components/shared/app-logo";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { PushPrompt } from "@/components/shared/push-prompt";
import { LocationFields } from "@/components/shared/location-fields";
import { OwnerScheduleEditor, OwnerPasswordField } from "./owner-onboarding-fields";
import styles from "./owner-signup-form.module.css";
import { workingHoursFromCourtAvailability } from "@/lib/venue-slots";
import { UsernameField } from "@/components/shared/username-field";
import { COMMUNITY_SPORTS } from "@/lib/constants";
import { useI18n } from "@/lib/i18n";
import { LanguageToggle } from "@/components/layout/language-toggle";
import { errorMessage } from "@/lib/utils";
import {useCloudflareApplication,applicationRequest} from "@/lib/cloudflare/application-client";
import { useAuth, type SignupVenue } from "@/lib/auth";
import type { VenueUnavailableSlot } from "@/lib/types";
import { matchesVenueSearch, venueLocationNames } from "@/lib/locations";

interface PoolVenue {
  id: string;
  name: string;
  address: string | null;
  country: string | null;
  governorate: string | null;
  area: string | null;
  rental_cost: number | null;
  rental_hours: number | null;
}

type NewVenueDraft = {
  draftKey: string;
  contact_phone?: string;
  id?: string;
  name: string;
  address: string;
  country: string;
  governorate: string;
  area: string;
  sport: string;
  location_link: string;
  photos: string[];
  court_availability: (VenueUnavailableSlot & { court_number: number })[];
  rental_cost: string;
  court_count: string;
  fromPool?: boolean;
};

export function OwnerSignupForm() {
  const { t, lang } = useI18n();
  const ar = lang === "ar";
  const copy = (en: string, arabic: string) => ar ? arabic : en;
  const defaultCountry = "Egypt";
  const router = useRouter();
  const { signUp } = useAuth();const cloudflare=useCloudflareApplication();
  const [loading, setLoading] = useState(false);
  const submissionPending = useRef(false);
  const [step, setStep] = useState<0 | 1 | 2>(0);
  const [formError, setFormError] = useState("");
  const [openVenue, setOpenVenue] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const moveStep = (next: 0 | 1 | 2) => {
    setFormError(""); setStep(next);
    requestAnimationFrame(() => { heading.current?.focus({ preventScroll: true }); heading.current?.scrollIntoView({ block: "start" }); });
  };
  const [confirming, setConfirming] = useState(false);
  const [pushPromptOpen, setPushPromptOpen] = useState(false);
  const pendingNav = useRef<(() => void) | null>(null);

  const [location, setLocation] = useState({ country: defaultCountry, governorate: "", city: "" });
  const [businessName, setBusinessName] = useState("");
  const [account, setAccount] = useState({
    name: "",
    username: "",
    email: "",
    phone: "",
    password: "",
    password_confirm: "",
  });

  const [poolVenues, setPoolVenues] = useState<PoolVenue[]>([]);
  const [poolLoaded, setPoolLoaded] = useState(false);
  const [signupVenues, setSignupVenues] = useState<NewVenueDraft[]>([]);
  const [poolPickerOpen, setPoolPickerOpen] = useState(false);
  const [poolSearch, setPoolSearch] = useState("");
  const [uploadingPhoto, setUploadingPhoto] = useState<string | null>(null);
  const photoInputs = useRef<Record<string, HTMLInputElement | null>>({});

  const upload = useMutation({
    mutationFn: async ({ files, draftKey }: { files: File[]; draftKey: string }) => {
      let failed = 0;
      // Retain successful earlier images even if a later image fails.
      for (const file of files) {
        try {
          const url = await uploadSignupCourtPhoto(file);
          setSignupVenues(vs => vs.map(v => v.draftKey === draftKey ? { ...v, photos: [...v.photos, url] } : v));
        } catch { failed++; }
      }
      return failed;
    },
    onSuccess: failed => {
      if (failed) setFormError(copy("Some photos could not be uploaded. Keep the ones already added and retry the rest (JPG, PNG or WebP, max 4 MB each).", "في صور ما اترفعتش. الصور اللي اترفعت موجودة، جرّب ترفع الباقي تاني (JPG أو PNG أو WebP، ٤ ميجا للصورة)."));
    },
    onError: (err) => toast.error(errorMessage(err, t("sa_photo_failed"))),
  });

  const handlePhotoInput = (e: React.ChangeEvent<HTMLInputElement>, draftKey: string) => {
    const files = Array.from(e.target.files ?? []);
    if (!files.length || uploadingPhoto !== null) return;
    const venue = signupVenues.find(v => v.draftKey === draftKey);
    if (!venue) return;
    if (venue.photos.length + files.length > 20) { setFormError(copy("You can add up to 20 photos per court.", "تقدر تضيف لحد ٢٠ صورة لكل ملعب.")); e.target.value = ""; return; }
    setFormError("");
    setUploadingPhoto(draftKey);
    upload.mutate({ files, draftKey }, {
      onSettled: () => {
        setUploadingPhoto(null);
        if (photoInputs.current[draftKey]) photoInputs.current[draftKey]!.value = "";
      },
    });
  };

  const removeVenuePhoto = (index: number, url: string) =>
    setSignupVenues((vs) =>
      vs.map((v, idx) =>
        idx === index ? { ...v, photos: v.photos.filter((p) => p !== url) } : v
      )
    );

  useEffect(() => {
    let stale = false;
    (async () => {
      try {
        if(cloudflare){const r=await applicationRequest<{venues:PoolVenue[]}>("/api/cloudflare/venue-manager?action=pool");if(!stale)setPoolVenues(r.venues);return;}
        const { data } = await createClient()
          .from("venues")
          .select("id, name, address, country, governorate, area, rental_hours")
          .is("academy_id", null)
          .is("owner_profile_id", null)
          .order("name");
        if (stale) return;
        setPoolVenues((data ?? []) as PoolVenue[]);
      } catch {
        /* pool picker is optional; fail silently */
      } finally {
        if (!stale) setPoolLoaded(true);
      }
    })();
    return () => {
      stale = true;
    };
  }, [cloudflare]);

  const setAccountField = (k: keyof typeof account, v: string) =>
    setAccount((a) => ({ ...a, [k]: v }));

  const finishSignup = async () => {
    if (submissionPending.current) return;
    submissionPending.current = true;
    setLoading(true);
    setFormError("");
    try {
      const destination = "/playgrounds";
      const venues: SignupVenue[] = signupVenues.map((v) => ({
        ...(v.id ? { id: v.id } : {}),
        name: v.name.trim() || businessName.trim(),
        address: v.address.trim() || null,
        contact_phone: v.contact_phone?.trim() || account.phone.trim(),
        rental_hours: 1,
        ...(v.country ? { country: v.country } : {}),
        ...(v.governorate ? { governorate: v.governorate } : {}),
        ...(v.area ? { area: v.area } : {}),
        sport: v.sport && v.sport !== "none" ? v.sport.trim() : null,
        location_link: v.location_link.trim() || null,
        ...(v.photos.length ? { photos: v.photos } : {}),
        ...(v.court_availability.length
          ? {
              court_availability: v.court_availability,
              working_hours: workingHoursFromCourtAvailability(v.court_availability),
            }
          : {}),
        rental_cost: v.rental_cost.trim() !== "" ? Number(v.rental_cost) : null,
        court_count: v.court_count.trim() !== "" ? Number(v.court_count) : 1,
      }));
      if(cloudflare){const r=await applicationRequest<{user:{id:string}}>("/api/cloudflare/register",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({ownerMode:true,email:account.email.trim(),password:account.password,name:account.name.trim(),username:account.username.trim(),phone:account.phone.trim(),businessName:businessName.trim(),country:location.country.trim(),governorate:location.governorate.trim(),area:location.city.trim(),ownerVenues:venues})});if(!r.user?.id)throw new Error("SIGNUP_FAILED");toast.success(t("signup_success"));window.location.assign(destination);return;}
      const { session } = await signUp(
        account.email.trim(),
        account.password,
        account.name.trim(),
        account.username.trim(),
        account.phone.trim(),
        {
          ownerMode: true,
          businessName: businessName.trim(),
          country: location.country.trim(),
          governorate: location.governorate.trim(),
          city: location.city.trim(),
          ownerVenues: venues,
        },
        destination
      );
      // Submission intent is not itself a conversion. Analytics verifies the
      // authenticated account's actual court rows and review status later.
      if (venues.length > 0) rememberOwnerVenueSubmission();
      if (session) {
        toast.success(t("signup_success"));
        pendingNav.current = () => {
          router.push(destination);
          router.refresh();
        };
        setPushPromptOpen(true);
      } else {
        setConfirming(true);
        toast.info(t("signup_check_email"));
      }
    } catch (error) {
      const code = (error as { code?: string })?.code;
      if (code === "ACCOUNT_OR_COURT_ALREADY_EXISTS" || code === "USERNAME_TAKEN") {
        moveStep(0);
        setFormError(copy("This email or username may already be registered. Check your details or sign in.", "الإيميل أو اسم المستخدم ممكن يكون مسجل قبل كده. راجع بياناتك أو سجّل الدخول."));
      } else if (code === "COURT_CLAIM_UNAVAILABLE") {
        moveStep(1);
        setFormError(copy("An existing court is no longer available to claim. Remove it or choose another.", "في ملعب موجود مبقاش متاح للربط. احذفه من الطلب أو اختار ملعب تاني."));
      } else {
        setFormError(code === "TOO_MANY_ATTEMPTS"
          ? copy("Too many attempts. Please wait a little and try again; your details remain here.", "محاولات كتير. استنى شوية وجرّب تاني، بياناتك لسه موجودة.")
          : copy("We couldn't submit your application. Check your details and try again. Your progress is still here.", "مقدرناش نبعت الطلب. راجع البيانات وجرّب تاني، كل اللي كتبته لسه موجود."));
      }
    } finally {
      submissionPending.current = false;
      setLoading(false);
    }
  };

  const validPhone = (phone: string) => /^[+()0-9 .-]+$/.test(phone) && /^\d{7,15}$/.test(phone.replace(/\D/g, ""));
  const accountIssue = () => {
    if (!businessName.trim()) return copy("Enter your business or court name.", "اكتب اسم النشاط أو الملعب.");
    if (businessName.trim().length > 120) return copy("Use a shorter business name.", "اختصر اسم النشاط شوية.");
    if (!account.name.trim()) return copy("Enter your name.", "اكتب اسمك.");
    if (!/^[a-z0-9_]{3,20}$/.test(account.username.trim())) return t("field_username_invalid");
    if (!validPhone(account.phone.trim())) return copy("Enter a valid phone number (7–15 digits).", "اكتب رقم موبايل صحيح من ٧ لـ١٥ رقم.");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(account.email.trim())) return t("field_invalid_email");
    if (account.password.length < (cloudflare ? 8 : 6)) return copy(`Use at least ${cloudflare ? 8 : 6} characters for your password.`, `كلمة السر لازم تكون ${cloudflare ? 8 : 6} حروف على الأقل.`);
    if (cloudflare && new TextEncoder().encode(account.password).length > 72) return copy("Use a shorter password (up to 72 UTF-8 bytes).", "استخدم كلمة سر أقصر (حد أقصى ٧٢ بايت).");
    if (account.password !== account.password_confirm) return t("field_password_mismatch");
    if (!location.country.trim()) return copy("Choose your country.", "اختار البلد.");
    return "";
  };
  const missingFields = (v: NewVenueDraft) => v.fromPool ? [] : missingCourtSubmissionFields({
    name: v.name, address: v.address,
    sport_id: v.sport && v.sport !== "none" ? v.sport : null,
    contact_phone: v.contact_phone?.trim() || account.phone.trim(),
    country: v.country, governorate: v.governorate, area: v.area,
    location_link: v.location_link.trim(), photos: v.photos,
    court_availability: v.court_availability, rental_cost: v.rental_cost === "" ? null : Number(v.rental_cost),
    rental_hours: 1, court_count: Number(v.court_count)
  });
  const checkCourts = () => {
    if (uploadingPhoto !== null) { setFormError(copy("Wait for the photos to finish uploading.", "استنى الصور تخلص رفع.")); return false; }
    for (const [index, venue] of signupVenues.entries()) {
      const missing = missingFields(venue);
      if (missing.length) {
        setOpenVenue(venue.draftKey);
        setFormError(`${venue.name || copy(`Court ${index + 1}`, `الملعب ${index + 1}`)}: ${copy("Complete", "كمّل")} ${missing.map(field => COURT_REVIEW_FIELDS[field][ar ? "ar" : "en"]).join(" · ")}`);
        return false;
      }
    }
    return true;
  };
  const next = () => {
    if (step === 0) {
      const issue = accountIssue();
      if (issue) { setFormError(issue); return; }
      if (document.getElementById("username")?.getAttribute("aria-invalid") === "true") {
        setFormError(copy("Choose an available username.", "اختار اسم مستخدم متاح."));
        return;
      }
      moveStep(1);
    } else if (step === 1 && checkCourts()) moveStep(2);
  };
  const onSubmit = () => {
    const issue = accountIssue();
    if (issue) { moveStep(0); setFormError(issue); return; }
    if (!checkCourts()) { setStep(1); return; }
    void finishSignup();
  };

  const addNewVenueDraft = () => {
    if (signupVenues.length >= 10 || uploadingPhoto !== null) return;
    const draftKey = crypto.randomUUID();
    setSignupVenues(vs => [...vs, {
      draftKey, name: vs.length === 0 ? businessName.trim() : "", address: "",
      country: location.country || defaultCountry, governorate: location.governorate,
      area: location.city, sport: "", location_link: "", photos: [],
      court_availability: [], rental_cost: "", court_count: "1",
    }]);
    setOpenVenue(draftKey);
    setFormError("");
  };
  const addPoolVenueDraft = (v: PoolVenue) => {
    if (signupVenues.length >= 10 || uploadingPhoto !== null) return;
    setSignupVenues(vs => [...vs, {
      draftKey: crypto.randomUUID(), id: v.id, fromPool: true, name: v.name, address: v.address ?? "",
      country: v.country ?? location.country, governorate: v.governorate ?? location.governorate,
      area: v.area ?? location.city, sport: "", location_link: "", photos: [],
      court_availability: [], rental_cost: v.rental_cost != null ? String(v.rental_cost) : "", court_count: "1",
    }]);
    setOpenVenue(null);
    setFormError("");
  };
  const setSignupVenue = (i: number, patch: Partial<NewVenueDraft>) =>
    setSignupVenues((vs) => vs.map((v, idx) => (idx === i ? { ...v, ...patch } : v)));
  const removeSignupVenue = (i: number) => {
    if (uploadingPhoto !== null) return;
    if (signupVenues[i]?.draftKey === openVenue) setOpenVenue(null);
    setSignupVenues((vs) => vs.filter((_, idx) => idx !== i));
    setFormError("");
  };

  const takenPoolIds = new Set(signupVenues.map((v) => v.id).filter((id): id is string => !!id));
  const claimablePoolVenues = poolVenues.filter(v => !takenPoolIds.has(v.id));
  const availablePoolVenues = claimablePoolVenues.filter(v => matchesVenueSearch(v, poolSearch));


  const stepLabels = [
    copy("Your account", "حسابك"),
    copy("Your courts", "ملاعبك"),
    copy("Review & send", "راجع وابعت"),
  ];
  const stepDescriptions = [
    copy("Start with the details we use to manage your account and contact you.", "ابدأ ببيانات حسابك اللي هنتواصل معاك عليها."),
    copy("Add a new court or request to claim an existing one. You can also add courts from your account after your owner application is approved.", "ضيف ملعب جديد أو اطلب ربط ملعب موجود. وتقدر تضيف ملاعب من حسابك بعد الموافقة على طلبك."),
    copy("Make sure everything looks right. We’ll review your application before any new court appears in the directory.", "راجع بياناتك قبل ما تبعت. فريق بلايزا هيراجع طلبك قبل ظهور أي ملعب جديد."),
  ];
  const localizedLocation = (country: string, governorate: string, area: string) =>
    venueLocationNames({ country, governorate, area }, lang).join(" · ");
  const isBusy = loading || uploadingPhoto !== null;
  const backIcon = ar ? <ArrowRight size={17} /> : <ArrowLeft size={17} />;
  const nextIcon = ar ? <ArrowLeft size={17} /> : <ArrowRight size={17} />;

  return (
    <main dir={ar ? "rtl" : "ltr"} className={`pwa-pad-top ${styles.page}`}>
      <RegistrationStart event="venue_registration_started" />
      <header className={styles.topbar}>
        <Link href="/" aria-label={copy("Playza home", "بلايزا الرئيسية")}><AppLogo className={styles.logo} /></Link>
        <div className={styles.topActions}>
          <Link href="/login" className={styles.signIn}>{copy("Already have an account?", "عندك حساب؟")} <strong>{copy("Sign in", "دخول")}</strong></Link>
          <LanguageToggle />
        </div>
      </header>
      <div className={styles.layout}>
        <aside className={styles.story}>
          <div className={styles.storyPhoto} aria-hidden="true" />
          <div className={styles.storyContent}>
            <p className={styles.eyebrow}><span />{copy("PLAYZA FOR COURT OWNERS", "بلايزا لأصحاب الملاعب")}</p>
            <h1>{copy("Your court.\nMore games.", "ملعبك.\nماتشات أكتر.")}</h1>
            <p className={styles.storyIntro}>{copy("List your courts for free, set your own rental rate and let Playza handle bookings.", "ضيف ملعبك مجانًا، حدد سعر الإيجار وسيب الحجوزات على بلايزا.")}</p>
            <div className={styles.storyMetrics}>
              <div><strong>0%</strong><span>{copy("Commission on your rental", "عمولة على الإيجار")}</span></div>
              <div><strong>{copy("100%", "100%")}</strong><span>{copy("Your rental rate is yours", "سعر الإيجار كله ليك")}</span></div>
            </div>
            <ul className={styles.storyList}>
              <li><Check size={16} aria-hidden="true" /> {copy("Full payment before a booking is confirmed", "الحجوزات بتتأكد بعد مراجعة سداد المبلغ كامل")}</li>
              <li><Check size={16} aria-hidden="true" /> {copy("Track your rental payouts from your account", "تابع مستحقات الإيجار من حسابك")}</li>
            </ul>
            <div className={styles.storyReview}><ShieldCheck size={22} aria-hidden="true" /><span>{copy("Reviewed by the Playza team before your court goes live.", "فريق بلايزا بيراجع الطلب قبل ما ملعبك يظهر للاعبين.")}</span></div>
          </div>
        </aside>

        <section className={styles.panel} aria-label={copy("Court owner registration", "تسجيل صاحب ملعب")}>
          <div className={styles.panelHeader}>
            <div className={styles.progressCaption}><span>{copy("COURT OWNER REGISTRATION", "تسجيل صاحب ملعب")}</span><strong>{copy(`Step ${step + 1} of 3`, `خطوة ${step + 1} من 3`)}</strong></div>
            <ol className={styles.steps} aria-label={copy("Registration progress", "خطوات التسجيل")}>
              {stepLabels.map((label, index) => <li key={label} data-active={index === step} data-complete={index < step} aria-current={index === step ? "step" : undefined}>
                <button type="button" disabled={isBusy || confirming || index >= step} onClick={() => moveStep(index as 0 | 1 | 2)}>
                  <span className={styles.stepNumber}>{index < step ? <Check size={15} /> : index + 1}</span><span>{label}</span>
                </button>
              </li>)}
            </ol>
            <h2 ref={heading} tabIndex={-1} className={styles.stepTitle}>{stepLabels[step]}</h2>
            <p className={styles.stepDescription}>{stepDescriptions[step]}</p>
          </div>
          <div className={styles.formBody} key={step}>
            {step === 0 && <form id="owner-account" className={styles.flow} onSubmit={event => { event.preventDefault(); next(); }}>
              <div className={styles.sectionHead}><h3>{copy("Business & contact", "بيانات النشاط والتواصل")}</h3><span>{copy("Required", "مطلوبة")}</span></div>
              <div className={styles.grid}>
                <div><Label htmlFor="owner-business">{t("owner_business_name")} *</Label><Input id="owner-business" autoComplete="organization" maxLength={120} value={businessName} onChange={e => setBusinessName(e.target.value)} placeholder={t("owner_business_name_placeholder")} required /></div>
                <div><Label htmlFor="owner-name">{t("owner_contact_name")} *</Label><Input id="owner-name" autoComplete="name" maxLength={100} value={account.name} onChange={e => setAccountField("name", e.target.value)} required /></div>
                <div><Label htmlFor="owner-phone">{t("signup_phone")} *</Label><Input id="owner-phone" type="tel" autoComplete="tel" dir="ltr" maxLength={40} value={account.phone} onChange={e => setAccountField("phone", e.target.value)} required /></div>
                <div><Label htmlFor="owner-email">{t("login_email")} *</Label><Input id="owner-email" type="email" dir="ltr" autoComplete="email" maxLength={254} value={account.email} onChange={e => setAccountField("email", e.target.value)} required /></div>
              </div>
              <div className={styles.subsection}>
                <h3>{copy("Business location", "مكان النشاط")}</h3>
                <p>{copy("Country is required. Add your city to prefill new courts.", "البلد مطلوبة. اختار المحافظة والمدينة لو عاوز نملأ مكان الملاعب الجديدة تلقائي.")}</p>
                <LocationFields country={location.country} governorate={location.governorate} city={location.city} onCountryChange={v => setLocation(l => ({ ...l, country: v }))} onGovernorateChange={v => setLocation(l => ({ ...l, governorate: v }))} onCityChange={v => setLocation(l => ({ ...l, city: v }))} />
              </div>
              <div className={styles.subsection}>
                <h3>{copy("Login details", "بيانات تسجيل الدخول")}</h3>
                <UsernameField value={account.username} onChange={v => setAccountField("username", v)} />
                <div className={styles.grid}>
                  <OwnerPasswordField id="owner-password" label={t("login_password")} value={account.password} onChange={v => setAccountField("password", v)} />
                  <OwnerPasswordField id="owner-password-confirm" label={t("signup_confirm_password")} value={account.password_confirm} onChange={v => setAccountField("password_confirm", v)} />
                </div>
                <p className={styles.hint}>{copy(`At least ${cloudflare ? 8 : 6} characters. Your password is never shown in the review.`, `على الأقل ${cloudflare ? 8 : 6} حروف. كلمة السر مش هتظهر في المراجعة.`)}</p>
              </div>
            </form>}

            {step === 1 && <div className={styles.flow}>
              <div className={styles.venueActions}>
                <button type="button" className={styles.addVenue} onClick={addNewVenueDraft} disabled={isBusy || signupVenues.length >= 10}>
                  <span className={styles.actionIcon}><Plus size={19} /></span>
                  <span><strong>{copy("Add a new court", "ضيف ملعب جديد")}</strong><small>{copy("Location, price, photos and schedule", "المكان والسعر والصور والمواعيد")}</small></span>
                  {nextIcon}
                </button>
                <button type="button" className={styles.claimVenue} disabled={isBusy || !poolLoaded || claimablePoolVenues.length === 0 || signupVenues.length >= 10} onClick={() => { setPoolSearch(""); setPoolPickerOpen(true); }}>
                  <span className={styles.actionIcon}><List size={19} /></span>
                  <span><strong>{copy("Claim an existing court", "اربط ملعب موجود")}</strong><small>{!poolLoaded ? copy("Loading courts…", "جاري تحميل الملاعب…") : claimablePoolVenues.length ? copy("Already listed on Playza", "موجود بالفعل على بلايزا") : copy("No courts available to claim", "مفيش ملاعب متاحة للربط دلوقتي")}</small></span>
                  {nextIcon}
                </button>
              </div>
              {signupVenues.length === 0 ? <div className={styles.empty}><LandPlot size={30} strokeWidth={1.4} aria-hidden="true" /><h3>{copy("Your first court starts here", "هنا هتضيف أول ملعب ليك")}</h3><p>{copy("You can submit an owner account without a court, then add all the details after you sign in.", "تقدر تبعت طلب حساب صاحب ملعب من غير ما تضيف ملعب دلوقتي، وتكمل التفاصيل بعد تسجيل الدخول.")}</p></div> : <div className={styles.venueStack}>
                {signupVenues.map((v, i) => {
                  const expanded = openVenue === v.draftKey;
                  const missing = missingFields(v);
                  const fieldId = (name: string) => `owner-court-${i}-${name}`;
                  return <article key={v.draftKey} className={styles.venueCard} data-expanded={expanded}>
                    <div className={styles.venueHeader}>
                      <button type="button" className={styles.venueAccordion} aria-expanded={expanded} aria-controls={fieldId("panel")} onClick={() => setOpenVenue(expanded ? null : v.draftKey)}>
                        <span className={styles.venueIndex}>{String(i + 1).padStart(2, "0")}</span>
                        <span className={styles.venueTitle}><strong>{v.name || copy(`Court ${i + 1}`, `ملعب ${i + 1}`)}</strong><small>{v.fromPool ? copy("Existing court · claim for review", "ملعب موجود · طلب ربط ومراجعة") : missing.length ? copy(`${missing.length} details to complete`, `متبقي ${missing.length} بيانات`) : copy("Ready for review", "جاهز للمراجعة")}</small></span>
                        {expanded ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
                      </button>
                      <Button type="button" variant="ghost" size="icon" disabled={isBusy} aria-label={copy(`Remove court ${i + 1}`, `احذف الملعب ${i + 1}`)} onClick={() => removeSignupVenue(i)}><Trash2 size={17} className="text-destructive" /></Button>
                    </div>
                    {expanded && <div className={styles.venueFields} id={fieldId("panel")}>
                      {v.fromPool ? <p className={styles.hint}>{localizedLocation(v.country, v.governorate, v.area)}{v.address ? ` · ${v.address}` : ""}. {copy("Existing court details are preserved; ownership is not transferred until Playza approves your request.", "بيانات الملعب الموجود هتفضل زي ما هي، والربط بحسابك مش هيتم إلا بعد موافقة بلايزا.")}</p> : <>
                        <div className={styles.grid}>
                          <div><Label htmlFor={fieldId("name")}>{copy("Court name", "اسم الملعب")} *</Label><Input id={fieldId("name")} maxLength={120} value={v.name} onChange={e => setSignupVenue(i, { name: e.target.value })} /></div>
                          <div><Label htmlFor={fieldId("phone")}>{copy("Court contact number", "رقم التواصل للملعب")} *</Label><Input id={fieldId("phone")} type="tel" dir="ltr" maxLength={40} value={v.contact_phone ?? account.phone} onChange={e => setSignupVenue(i, { contact_phone: e.target.value })} /><p className={styles.hint}>{copy("Starts with your account phone; change it if needed.", "بنستخدم رقم حسابك تلقائي، وتقدر تغيّره.")}</p></div>
                        </div>
                        <div className={styles.grid}>
                          <div><Label>{t("owner_playground_sport")} *</Label><Select value={v.sport} onValueChange={val => setSignupVenue(i, { sport: val })}><SelectTrigger aria-label={t("owner_playground_sport")}><SelectValue placeholder={t("owner_playground_sport_placeholder")} /></SelectTrigger><SelectContent>{COMMUNITY_SPORTS.map(name => <SelectItem key={name} value={name}>{name}</SelectItem>)}</SelectContent></Select></div>
                          <div><Label htmlFor={fieldId("count")}>{t("venues_court_count")} *</Label><Input id={fieldId("count")} type="number" min="1" max="100" step="1" dir="ltr" value={v.court_count} onChange={e => setSignupVenue(i, { court_count: e.target.value })} /><p className={styles.hint}>{t("venues_court_count_hint")}</p></div>
                        </div>
                        <div><Label htmlFor={fieldId("price")}>{t("owner_playground_cost")} (EGP) *</Label><Input id={fieldId("price")} type="number" min="0" step="0.01" inputMode="decimal" placeholder="0.00" dir="ltr" value={v.rental_cost} onChange={e => setSignupVenue(i, { rental_cost: e.target.value })} /><p className={styles.hint}>{t("owner_playground_cost_hint")}</p></div>
                        <div className={styles.subsection}>
                          <h3>{copy("Location & directions", "المكان والعنوان")}</h3>
                          <LocationFields country={v.country} governorate={v.governorate} city={v.area} onCountryChange={val => setSignupVenue(i, { country: val })} onGovernorateChange={val => setSignupVenue(i, { governorate: val })} onCityChange={val => setSignupVenue(i, { area: val })} />
                          <div><Label htmlFor={fieldId("address")}>{copy("Full address", "العنوان بالتفصيل")} *</Label><Input id={fieldId("address")} maxLength={1000} value={v.address} onChange={e => setSignupVenue(i, { address: e.target.value })} /></div>
                          <div><Label htmlFor={fieldId("maps")}>{t("owner_playground_location_link")} *</Label><Input id={fieldId("maps")} type="url" dir="ltr" maxLength={1000} placeholder="https://maps.google.com/…" value={v.location_link} onChange={e => setSignupVenue(i, { location_link: e.target.value })} /><p className={styles.hint}>{copy("Copy the share link from your court's map listing.", "انسخ لينك مشاركة المكان من خرائط جوجل.")}</p></div>
                        </div>
                        <div className={styles.subsection}>
                          <h3>{copy("Court photos", "صور الملعب")} *</h3>
                          <p className={styles.hint}>{t("owner_playground_photos_hint")} {copy("Up to 20 photos.","لحد ٢٠ صورة.")}</p>
                          <div className={styles.photoGrid}>
                            {v.photos.map((url, photoIndex) => <div key={url} className={styles.photo}>
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img src={url} alt={copy(`Court photo ${photoIndex + 1}`, `صورة الملعب ${photoIndex + 1}`)} />
                              <button type="button" disabled={isBusy} aria-label={copy(`Remove photo ${photoIndex + 1}`, `احذف صورة ${photoIndex + 1}`)} onClick={() => removeVenuePhoto(i, url)}><X size={16} /></button>
                            </div>)}
                            <button type="button" className={styles.uploadTile} disabled={isBusy || v.photos.length >= 20} onClick={() => photoInputs.current[v.draftKey]?.click()} aria-busy={uploadingPhoto === v.draftKey}>
                              {uploadingPhoto === v.draftKey ? <Loader2 className="animate-spin" size={24} /> : <ImagePlus size={24} strokeWidth={1.6} />}
                              <span>{uploadingPhoto === v.draftKey ? copy("Uploading…", "جاري الرفع…") : t("owner_playground_add_photos")}</span>
                            </button>
                            <input ref={el => { photoInputs.current[v.draftKey] = el; }} type="file" accept="image/jpeg,image/png,image/webp" multiple hidden onChange={e => handlePhotoInput(e, v.draftKey)} aria-label={copy("Upload court photos", "ارفع صور الملعب")} />
                          </div>
                        </div>
                        <OwnerScheduleEditor value={v.court_availability} courtCount={Math.min(100, Math.max(1, Math.floor(Number(v.court_count) || 1)))} onChange={val => setSignupVenue(i, { court_availability: val })} />
                      </>}
                    </div>}
                  </article>;
                })}
              </div>}
              <p className={styles.hint}>{copy("You can add up to 10 courts in one application.", "تقدر تضيف لحد ١٠ ملاعب في الطلب الواحد.")}</p>
            </div>}

            {step === 2 && <div className={styles.flow}>
              <div className={styles.reviewCard}>
                <div className={styles.sectionHead}><h3>{copy("Your account", "حسابك")}</h3><button type="button" disabled={isBusy || confirming} className={styles.editLink} onClick={() => moveStep(0)}>{copy("Edit", "تعديل")}</button></div>
                <dl className={styles.reviewDetails}>
                  <div><dt>{copy("Business", "النشاط")}</dt><dd>{businessName}</dd></div>
                  <div><dt>{copy("Contact", "اسمك")}</dt><dd>{account.name}</dd></div>
                  <div><dt>{copy("Username", "اسم المستخدم")}</dt><dd dir="ltr">@{account.username}</dd></div>
                  <div><dt>{copy("Phone", "الموبايل")}</dt><dd dir="ltr">{account.phone}</dd></div>
                  <div><dt>{copy("Email", "الإيميل")}</dt><dd dir="ltr">{account.email}</dd></div>
                  <div><dt>{copy("Business location", "مكان النشاط")}</dt><dd>{localizedLocation(location.country, location.governorate, location.city)}</dd></div>
                </dl>
              </div>
              <div className={styles.reviewCard}>
                <div className={styles.sectionHead}><h3>{copy(`Courts (${signupVenues.length})`, `الملاعب (${signupVenues.length})`)}</h3><button type="button" disabled={isBusy || confirming} className={styles.editLink} onClick={() => moveStep(1)}>{copy("Edit", "تعديل")}</button></div>
                {!signupVenues.length ? <p>{copy("No courts added yet. Your owner application can be submitted, and you can add courts from your account once it is approved.", "لسه مفيش ملاعب. تقدر تبعت طلب حساب صاحب ملعب وتضيف الملاعب بعد ما حسابك يتوافق عليه.")}</p> : <ul className={styles.reviewVenues}>{signupVenues.map(v => <li key={v.draftKey}>
                  <div className={styles.reviewThumb}>{v.photos[0] ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={v.photos[0]} alt="" />
                  ) : <LandPlot size={23} />}</div>
                  <div><strong>{v.name}</strong><p>{v.fromPool ? copy("Ownership claim", "طلب ربط") : `${v.sport} · ${v.court_count} ${copy("courts", "ملعب")} · ${v.rental_cost} EGP/${copy("hr", "ساعة")}`}</p><small>{localizedLocation(v.country,v.governorate,v.area)}</small></div>
                  <CheckCircle2 size={20} className="text-success-ink" aria-hidden="true" />
                </li>)}</ul>}
              </div>
              <div className={styles.reviewNotice}><ShieldCheck size={25} strokeWidth={1.8} /><div><strong>{copy("What happens next?", "إيه اللي هيحصل بعد كده؟")}</strong><p>{copy("Submit your application, then follow its review status in your owner dashboard. No registration fee is due.", "ابعت الطلب وتابع حالة المراجعة من لوحة تحكم صاحب الملعب. التسجيل نفسه مجاني.")}</p></div></div>
              {confirming && <p className={styles.reviewNotice} role="status">{t("signup_check_email")}</p>}
            </div>}
          </div>
          {formError && <div className={styles.error} role="alert">{formError}</div>}
          <footer className={styles.panelFooter}>
            {step > 0 ? <Button type="button" variant="outline" className={styles.backButton} disabled={isBusy || confirming} onClick={() => moveStep((step - 1) as 0 | 1)}>{backIcon}{copy("Back", "رجوع")}</Button> : <span className={styles.footerHint}>{copy("All data stays in this form as you go.", "بياناتك بتفضل موجودة وأنت بتكمل.")}</span>}
            {step < 2 ? <Button type={step === 0 ? "submit" : "button"} form={step === 0 ? "owner-account" : undefined} className={styles.primaryButton} disabled={isBusy} onClick={step === 1 ? next : undefined}>{step === 1 && signupVenues.length === 0 ? copy("Continue without courts", "كمل من غير ملاعب") : copy("Continue", "كمّل")}{nextIcon}</Button> : <Button type="button" className={styles.primaryButton} disabled={isBusy || confirming} onClick={onSubmit}>{loading && <Loader2 size={17} className="animate-spin" />}{loading ? t("signup_loading") : t("owner_signup_submit")}{!loading && nextIcon}</Button>}
          </footer>
        </section>
      </div>
      <p className={styles.bottom}>{copy("Playza · Court owner registration", "بلايزا · تسجيل صاحب ملعب")}</p>
        <Dialog open={poolPickerOpen} onOpenChange={setPoolPickerOpen}>
          <DialogContent className="max-h-[80vh] max-w-lg overflow-y-auto">
            <DialogHeader>
              <DialogTitle>{t("signup_playground_picker_title")}</DialogTitle>
              <DialogDescription>{copy("Choose only a court you own. The request will be reviewed before it is linked to your owner account.", "اختار بس الملعب اللي بتملكه. فريق بلايزا هيراجع الطلب قبل ما يربطه بحسابك.")}</DialogDescription>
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
                <div key={v.id} className="flex items-center justify-between gap-3 rounded-lg border p-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{v.name}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      {[...venueLocationNames(v, lang), v.address].filter(Boolean).join(" · ") || v.name}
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

    </main>
  );
}
