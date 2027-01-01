"use client";

import { ApplicationBackendProvider } from "@/lib/cloudflare/application-client";
import { applyAutomaticTheme } from "@/lib/automatic-theme";
import { useState, useEffect, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { I18nProvider } from "@/lib/i18n";
import { Toaster } from "@/components/ui/sonner";
import {approvalCountsChangedEvent,approvalCountsQueryKey} from "@/lib/admin-approval-counts";
import { NativePushSync } from "@/components/shared/native-push-sync";

export function Providers({ children,cloudflareApplication=false }: { children: ReactNode;cloudflareApplication?:boolean }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 30_000,
            refetchOnWindowFocus: false,
            retry: 1,
          },
        },
      })
  );

  useEffect(() => {
    applyAutomaticTheme();
    const timer = window.setInterval(applyAutomaticTheme, 30_000);
    const refresh = () => { if (document.visibilityState === "visible") applyAutomaticTheme(); };
    window.addEventListener("focus", applyAutomaticTheme);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", applyAutomaticTheme);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);

  useEffect(() => {
    if(!cloudflareApplication)return;
    const refreshCounts=()=>void queryClient.invalidateQueries({queryKey:approvalCountsQueryKey,exact:true});
    window.addEventListener(approvalCountsChangedEvent,refreshCounts);
    return ()=>window.removeEventListener(approvalCountsChangedEvent,refreshCounts);
  },[cloudflareApplication,queryClient]);

  return (
    <QueryClientProvider client={queryClient}>
      <ApplicationBackendProvider enabled={cloudflareApplication}><NativePushSync /><I18nProvider>{children}</I18nProvider></ApplicationBackendProvider>
      <Toaster richColors position="top-center" />
    </QueryClientProvider>
  );
}
