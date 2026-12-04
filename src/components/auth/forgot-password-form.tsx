"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { toast } from "sonner";
import { ArrowLeft, Loader2, MailCheck } from "lucide-react";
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

const schema = (t: (k: any) => string) =>
  z.object({
    email: z.string().email(t("field_invalid_email")),
  });

type FormValues = z.infer<ReturnType<typeof schema>>;

export function ForgotPasswordForm() {
  const { t } = useI18n();
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState(false);
  const [resendAvailableAt, setResendAvailableAt] = useState(0);
  const [remaining, setRemaining] = useState(0);
  const params = useSearchParams();
  const initialEmail = params.get("email") ?? "";

  useEffect(() => {
    // Some older reset email templates link to /auth/forgot-password instead
    // of the password editor. Preserve the one-time credentials while routing
    // them to the actual update screen. Do not send a second reset email.
    const query = new URLSearchParams(window.location.search);
    const fragment = new URLSearchParams(window.location.hash.replace(/^#/, ""));
    if (
      query.has("code") || query.has("token_hash") || query.get("recovery") === "1" ||
      fragment.has("access_token") || fragment.has("error_code") ||
      query.has("error_code") || query.has("error")
    ) {
      window.location.replace(`/auth/update-password${window.location.search}${window.location.hash}`);
    }
  }, []);

  useEffect(() => {
    if (!sent || !resendAvailableAt) return;
    const tick = () => setRemaining(Math.max(0, Math.ceil((resendAvailableAt - Date.now()) / 1000)));
    tick();
    const timer = window.setInterval(tick, 250);
    return () => window.clearInterval(timer);
  }, [sent, resendAvailableAt]);

  const form = useForm<FormValues>({
    resolver: zodResolver(schema(t)),
    defaultValues: { email: initialEmail },
  });

  const onSubmit = async (values: FormValues) => {
    if (loading || (sent && Date.now() < resendAvailableAt)) return;
    setLoading(true);
    try {
      const response = await fetch("/api/auth/request-password-reset", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        cache: "no-store",
        body: JSON.stringify({ email: values.email }),
      });
      if (!response.ok) throw new Error("Password recovery request failed");
      setSent(true);
      setResendAvailableAt(Date.now() + 30_000);
      setRemaining(30);
      toast.success(t("forgot_sent"));
    } catch {
      toast.error(t("forgot_failed"));
    } finally {
      setLoading(false);
    }
  };

  return (
    <main className="pwa-pad-top auth-page relative flex min-h-screen items-center justify-center overflow-hidden bg-background p-6">
      <div className="pointer-events-none absolute inset-0 bg-grid opacity-40" />
      <div className="pointer-events-none absolute -top-32 start-1/2 h-80 w-[36rem] -translate-x-1/2 rounded-full bg-accent blur-3xl rtl:translate-x-1/2" />
      <div className="absolute end-4 top-4">
        <LanguageToggle />
      </div>
      <div className="absolute start-4 top-4">
        <Button asChild variant="ghost" className="gap-1.5">
          <Link href="/login">
            <ArrowLeft className="h-4 w-4 rtl:rotate-180" />
            {t("forgot_back_login")}
          </Link>
        </Button>
      </div>

      <div className="relative w-full max-w-md">
        <div className="mb-6 flex flex-col items-center gap-3 text-center">
          <AppLogo className="w-44" />
          <h1 className="text-2xl font-extrabold">{sent ? (t("forgot_sent")) : t("forgot_title")}</h1>
          {!sent && <p className="text-sm text-muted-foreground">{t("forgot_subtitle")}</p>}
        </div>

        <Card>
          <CardContent className="p-6">
            {sent ? (
              <div role="status" className="space-y-4 text-center">
                <MailCheck className="mx-auto h-12 w-12 text-primary" aria-hidden="true" />
                <p className="text-base font-bold">{t("forgot_sent")}</p>
                <p className="text-sm leading-relaxed text-muted-foreground">
                  {t("forgot_sent")}
                </p>
                <p className="break-all rounded-lg bg-muted/40 px-3 py-2 text-sm font-medium" dir="ltr">{form.getValues("email")}</p>
                <Button type="button" variant="outline" className="w-full" disabled={loading || remaining > 0} onClick={() => void onSubmit({ email: form.getValues("email") })}>
                  {loading && <Loader2 className="me-2 h-4 w-4 animate-spin" />}
                  {"Resend reset link"}{remaining > 0 ? ` (${remaining}s)` : ""}
                </Button>
              </div>
            ) : <Form {...form}>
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
                <Button type="submit" className="w-full" disabled={loading}>
                  {loading && <Loader2 className="animate-spin" />}
                  {loading ? t("forgot_loading") : t("forgot_button")}
                </Button>
              </form>
            </Form>}
            <p className="mt-4 text-center text-sm text-muted-foreground">
              <Link href="/login" className="font-medium text-primary hover:underline">
                {t("forgot_back_login")}
              </Link>
            </p>
          </CardContent>
        </Card>
      </div>
    </main>
  );
}