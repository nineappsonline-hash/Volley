"use client";

import { confirmPendingSignup } from "@/lib/analytics/registrations";
import { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { AppLogo } from "@/components/shared/app-logo";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useI18n } from "@/lib/i18n";
import { LanguageToggle } from "@/components/layout/language-toggle";
import { authDestination } from "@/lib/auth-redirect";
import { useAuth } from "@/lib/auth";
import {useCloudflareApplication} from "@/lib/cloudflare/application-client";

export function CompleteProfileForm() {
  const { t, lang } = useI18n();
  const router = useRouter();
  const { signOut } = useAuth();
  const cloudflare=useCloudflareApplication();
  const searchParams = useSearchParams();
  const [phone, setPhone] = useState("");
  const [gender, setGender] = useState("");
  const [birthDay, setBirthDay] = useState("");
  const [birthMonth, setBirthMonth] = useState("");
  const [birthYear, setBirthYear] = useState("");

  // Accept Arabic/Eastern Arabic numerals as well as Western numerals.
  const digitsOnly = (value: string, max: number) => value
    .replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (digit) => String(digit.charCodeAt(0) - 0x06F0))
    .replace(/[^0-9]/g, "").slice(0, max);

  const day = Number(birthDay);
  const month = Number(birthMonth);
  const year = Number(birthYear);
  const dateCandidate = birthDay.length > 0 && birthMonth.length > 0 && birthYear.length === 4
    ? `${birthYear}-${birthMonth.padStart(2, "0")}-${birthDay.padStart(2, "0")}` : "";
  const parsedDate = dateCandidate ? new Date(`${dateCandidate}T00:00:00Z`) : null;
  const today = new Date();
  const todayLocal = new Date(Date.UTC(today.getFullYear(), today.getMonth(), today.getDate()));
  const validBirthDate = !!parsedDate && !Number.isNaN(parsedDate.getTime()) &&
    parsedDate.getUTCFullYear() === year && parsedDate.getUTCMonth() + 1 === month &&
    parsedDate.getUTCDate() === day && year >= 1900 && parsedDate <= todayLocal;
  const birthDate = validBirthDate ? dateCandidate : "";

  const [loading, setLoading] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  const onSignOut = async () => {
    if (loading || signingOut) return;
    setSigningOut(true);
    try {
      await signOut();
      router.replace("/login");
      router.refresh();
    } catch {
      toast.error(lang === "ar" ? "تعذّر تسجيل الخروج، جرّب مرة تانية." : "Could not sign out. Please try again.");
      setSigningOut(false);
    }
  };

  const canSubmit = phone.trim().length > 0 && !!gender && validBirthDate;

  const onSubmit = async () => {
    if (!canSubmit || signingOut) return;
    setLoading(true);
    try {
      const response = await fetch("/api/profile/complete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ phone: phone.trim(), gender, birth_date: birthDate }),
      });
      if (!response.ok) {
        const result = await response.json().catch(() => ({}));
        throw new Error(result.error || "Unable to save profile");
      }
      void confirmPendingSignup();
      const next = authDestination(searchParams.get("next"));
      if(cloudflare){window.location.replace(next);return;}
      router.push(next);
      router.refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("complete_profile_error"));
      setLoading(false);
    }
  };

  return (
    <main className="pwa-pad-top relative flex min-h-screen items-center justify-center overflow-hidden bg-background p-6">
      <div className="pointer-events-none absolute inset-0 bg-grid opacity-40" />
      <div className="pointer-events-none absolute -top-32 start-1/2 h-80 w-[36rem] -translate-x-1/2 rounded-full bg-accent blur-3xl rtl:translate-x-1/2" />
      <div className="absolute end-4 top-4">
        <LanguageToggle />
      </div>

      <div className="relative w-full max-w-md">
        <div className="mb-6 flex flex-col items-center gap-3 text-center">
          <AppLogo className="w-44" />
          <h1 className="text-2xl font-extrabold">{t("complete_profile_title")}</h1>
          <p className="text-sm text-muted-foreground">{t("complete_profile_subtitle")}</p>
        </div>

        <Card>
          <CardContent className="p-6">
            <div className="space-y-4">
              <div className="space-y-2">
                <Label>{t("complete_profile_phone")}</Label>
                <Input
                  dir="ltr"
                  inputMode="tel"
                  autoComplete="tel"
                  placeholder="+20 1xx xxx xxxx"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label>{t("complete_profile_gender")}</Label>
                <Select value={gender} onValueChange={setGender}>
                  <SelectTrigger aria-label={t("complete_profile_gender")}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="male">{t("games_gender_male")}</SelectItem>
                    <SelectItem value="female">{t("games_gender_female")}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>{t("complete_profile_birth_date")}</Label>
                <div className="grid grid-cols-[1fr_1fr_1.4fr] gap-2" dir="ltr" role="group" aria-label={t("complete_profile_birth_date")}>
                  <div className="space-y-1">
                    <Label htmlFor="birth-day" className="text-xs text-muted-foreground">{lang === "ar" ? "اليوم" : "Day"}</Label>
                    <Input
                      id="birth-day"
                      type="text"
                      inputMode="numeric"
                      autoComplete="bday-day"
                      placeholder="DD"
                      maxLength={2}
                      value={birthDay}
                      onChange={(e) => setBirthDay(digitsOnly(e.target.value, 2))}
                      aria-label="Day / اليوم"
                      className="text-center tabular-nums"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="birth-month" className="text-xs text-muted-foreground">{lang === "ar" ? "الشهر" : "Month"}</Label>
                    <Input
                      id="birth-month"
                      type="text"
                      inputMode="numeric"
                      autoComplete="bday-month"
                      placeholder="MM"
                      maxLength={2}
                      value={birthMonth}
                      onChange={(e) => setBirthMonth(digitsOnly(e.target.value, 2))}
                      aria-label="Month / الشهر"
                      className="text-center tabular-nums"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="birth-year" className="text-xs text-muted-foreground">{lang === "ar" ? "السنة" : "Year"}</Label>
                    <Input
                      id="birth-year"
                      type="text"
                      inputMode="numeric"
                      autoComplete="bday-year"
                      placeholder="YYYY"
                      maxLength={4}
                      value={birthYear}
                      onChange={(e) => setBirthYear(digitsOnly(e.target.value, 4))}
                      aria-label="Year / السنة"
                      className="text-center tabular-nums"
                    />
                  </div>
                </div>
                {(birthDay || birthMonth || birthYear) && !validBirthDate && (
                  <p className="text-xs text-muted-foreground" role="status">
                    {lang === "ar" ? "اكتب تاريخ صحيح: يوم، شهر، سنة" : "Enter a valid date: day, month, then year"}
                  </p>
                )}
              </div>
              <Button className="w-full" disabled={!canSubmit || loading || signingOut} onClick={onSubmit}>
                {loading && <Loader2 className="animate-spin" />}
                {loading ? t("complete_profile_loading") : t("complete_profile_button")}
              </Button>
              <Button type="button" variant="ghost" className="w-full" disabled={loading || signingOut} onClick={onSignOut}>
                {signingOut && <Loader2 className="animate-spin" />}
                {t("common_logout")}
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    </main>
  );
}