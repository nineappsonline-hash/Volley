"use client";

import { useEffect } from "react";
import Link from "next/link";
import { reportGameClientError } from "@/lib/report-game-client-error";

/** A React render error must never leave players on a blank crash screen.
 * Payment confirmation is handled by the server: retrying the page does not
 * submit another payment.
 */
export default function GamePageError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    // Error details remain in the browser console for support diagnosis.
    reportGameClientError(error, "game-render");
    console.error("[Playza game page] rendering failed", error);
  }, [error]);

  return (
    <main className="mx-auto flex min-h-[70vh] max-w-xl flex-col items-center justify-center gap-5 px-5 py-12 text-center">
      <div className="rounded-2xl border border-purple-200 bg-white p-7 shadow-lg">
        <h1 className="text-xl font-extrabold text-purple-950">
          حدثت مشكلة أثناء عرض صفحة الماتش
        </h1>
        <p className="mt-3 text-sm leading-7 text-purple-900">
          لو كنت رفعت إيصال الدفع، مش محتاج تدفع أو ترفع صورة تانية.
          راجع حالة حجزك من «حجوزاتي» الأول.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          <Link href="/dashboard/my-games"
            className="rounded-xl bg-[#c7ff00] px-5 py-3 text-sm font-extrabold text-[#261049]">
            عرض حجوزاتي
          </Link>
          <button type="button" onClick={() => reset()}
            className="rounded-xl border border-purple-300 px-5 py-3 text-sm font-bold text-purple-900">
            إعادة تحميل الصفحة
          </button>
        </div>
      </div>
    </main>
  );
}
