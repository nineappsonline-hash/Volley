"use client";

import { useEffect } from "react";
import { reportGameClientError } from "@/lib/report-game-client-error";

export function GameClientCrashObserver() {
  useEffect(() => {
    if (!window.location.pathname.startsWith("/games/")) return;
    const onError = (event: ErrorEvent) => {
      const error = event.error ?? new Error(event.message ?? "Unknown game error");
      reportGameClientError(error, /chunk|loading css/i.test(event.message ?? "") ? "game-chunk" : "game-render");
    };
    const onRejection = (event: PromiseRejectionEvent) => {
      reportGameClientError(event.reason, "game-unhandled");
    };
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    return () => {
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
    };
  }, []);
  return null;
}
