"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { toast } from "sonner";
import { ArrowLeft, ArrowRight, Building2, Loader2 } from "lucide-react";
import { CourtOwnerBenefits } from "./court-owner-benefits";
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
import { useI18n } from "@/lib/i18n";
import { LanguageToggle } from "@/components/layout/language-toggle";
import { GoogleSignInButton, OrDivider } from "@/components/auth/google-signin-button";
import { authDestination, authLink } from "@/lib/auth-redirect";
import { oauthFailureReason } from "@/lib/oauth-errors";
import { loginErrorKey } from "@/lib/login-errors.mjs";
import { useAuth } from "@/lib/auth";
import { useCloudflareApplication } from "@/lib/cloudflare/application-client";
import { useEffect } from "react";

const schema = (t: (k: any) => string) =>
  z.object({
    email: z.string().email(t("field_invalid_email")),
    password: z.string().min(1, t("field_required")),
  });

type FormValues = z.infer<ReturnType<typeof schema>>;

export function LoginForm({ cloudflarePreview = false }: { cloudflarePreview?: boolean }) {
  const { t } = useI18n();
  const router = useRouter();
  const searchParams = useSearchParams();
  const { signIn } = useAuth();
  const cloudflareApplication = useCloudflareApplication();
  const [loading, setLoading] = useState(false);
  const [oauthFailure, setOauthFailure] = useState<"expired" | "cancelled" | "provider" | null>(null);

  useEffect(() => {
    const fragment = new URLSearchParams(window.location.hash.slice(1));
    if (searchParams.get("error") || fragment.has("error") || fragment.has("error_description")) {
      const reason = searchParams.get("reason");
      setOauthFailure(reason === "expired" || reason === "cancelled" ? reason : oauthFailureReason(fragment.get("error_code") || fragment.get("error")));
      // Provider descriptions may contain sensitive details: never render them,
      // and remove the error fragment from the address bar.
      if (fragment.has("error") || fragment.has("error_description")) window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
    }
    if (searchParams.get("passwordUpdated") === "1") {
      toast.success(t("login_password_updated"));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const form = useForm<FormValues>({
    resolver: zodResolver(schema(t)),
    defaultValues: { email: "", password: "" },
  });

  const onSubmit = async (values: FormValues) => {
    setLoading(true);
    try {
      if (cloudflarePreview) {
        const response = await fetch("/api/cloudflare/auth", {
          method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify(values), credentials: "same-origin",
        });
        const result = await response.json();
        if (!response.ok) throw { code: result.error, status: response.status };
        router.push("/migration-preview");
        router.refresh();
        return;
      }
      await signIn(values.email, values.password);
      const target=`/auth/continue?next=${encodeURIComponent(authDestination(searchParams.get("redirectedFrom")))}`;
      // Authenticate from a fresh document after the server has set its cookie.
      // A prefetched guest RSC response must never send the player back to login.
      if(cloudflareApplication){window.location.replace(target);return;}
      router.push(target);
      router.refresh();
    } catch (error) {
      toast.error(t(loginErrorKey(error)));
    } finally {
      setLoading(false);
    }
  };

  return (
    <main className="arena-auth pwa-pad-top auth-page relative flex min-h-screen items-center justify-center overflow-hidden bg-background p-6">
      <div className="absolute end-4 top-4">
        <LanguageToggle />
      </div>
      <div className="absolute start-4 top-4">
        <Button asChild variant="ghost" className="gap-1.5">
          <Link href="/">
            <ArrowLeft className="h-4 w-4 rtl:rotate-180" />
            {t("auth_back_home")}
          </Link>
        </Button>
      </div>

      <div className="relative w-full max-w-md">
        <div className="mb-6 flex flex-col items-center gap-3 text-center">
          <AppLogo className="w-36" />
          <h1 className="text-2xl font-extrabold">{t("login_title")}</h1>
          <p className="text-sm text-muted-foreground">{t("login_subtitle")}</p>
        </div>

        <Card className="rounded-lg border-[#367568] shadow-none">
          <CardContent className="p-6">
            {oauthFailure && <p role="alert" className="mb-4 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{t(oauthFailure === "expired" ? "login_google_expired" : oauthFailure === "cancelled" ? "login_google_cancelled" : "login_google_return_error")}</p>}
            <Form {...form}>
              <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
                <FormField
                  control={form.control}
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
                <FormField
                  control={form.control}
                  name="password"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t("login_password")}</FormLabel>
                      <FormControl>
                        <Input
                          type="password"
                          dir="ltr"
                          autoComplete="current-password"
                          {...field}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <div className="flex justify-end">
                  <Link
                    href={cloudflareApplication ? "/cloudflare/forgot-password" : `/auth/forgot-password?email=${encodeURIComponent(form.watch("email"))}`}
                    className="inline-flex min-h-10 items-center rounded-lg px-2 text-sm font-bold text-primary underline-offset-4 transition-colors hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  >
                    {t("login_forgot_password")}
                  </Link>
                </div>
                <Button type="submit" className="w-full" disabled={loading}>
                  {loading && <Loader2 className="animate-spin" />}
                  {loading ? t("login_loading") : t("login_button")}
                </Button>
              </form>
            </Form>
            <div className="mt-4">
              <OrDivider />
            </div>
            <GoogleSignInButton className="mt-4 w-full" destination={authDestination(searchParams.get("redirectedFrom"))} />
            <p className="mt-4 text-center text-sm text-muted-foreground">
              {t("login_no_account")}{" "}
              <Link href={authLink("/signup", authDestination(searchParams.get("redirectedFrom")))} className="font-medium text-primary hover:underline">
                {t("login_signup_link")}
              </Link>
            </p>
            <div className="mt-6"><CourtOwnerBenefits /></div>
            <div className="mt-10 border-t border-border/60 pt-6">
              <Button asChild variant="outline" className="group h-auto min-h-14 w-full justify-start gap-3 whitespace-normal rounded-xl border-border bg-gradient-to-br from-card to-background px-4 py-3 text-start text-brand-950 shadow-sm transition-colors hover:border-brand-600/40 hover:bg-accent hover:text-brand-950 ">
                <Link href="/signup?mode=tenant">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand-700/10 text-brand-700 "><Building2 className="h-[18px] w-[18px]" aria-hidden="true" /></span>
                  <span className="flex-1 text-sm font-semibold">{t("signup_register_academy")}</span>
                  <ArrowRight className="h-4 w-4 shrink-0 text-brand-700/70 rtl:rotate-180" aria-hidden="true" />
                </Link>
              </Button>
              <p className="mx-auto mt-3 max-w-xs text-center text-xs leading-relaxed text-muted-foreground">{t("signup_register_academy_hint")}</p>
            </div>
          </CardContent>
        </Card>
      </div>
    </main>
  );
}