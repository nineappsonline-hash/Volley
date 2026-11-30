"use client";
import { Component, type ErrorInfo, type ReactNode } from "react";
import Link from "next/link";
import { reportGameClientError } from "@/lib/report-game-client-error";

type Props = { children: ReactNode; onRecover?: () => void };
type State = { failed: boolean };

export class GamePaymentBoundary extends Component<Props, State> {
  state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  componentDidCatch(error: Error, _info: ErrorInfo) {
    reportGameClientError(error, "game-payment");
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div role="alert" className="rounded-2xl border border-purple-200 bg-white p-5 text-center text-sm text-purple-950">
        <h2 className="text-base font-extrabold">حصلت مشكلة في عرض نافذة الدفع</h2>
        <p className="mt-2 leading-7">لو رفعت الإيصال، ما تحوّلش فلوس تاني. راجع حالة الحجز قبل المحاولة من جديد.</p>
        <div className="mt-4 flex flex-wrap justify-center gap-2">
          <Link href="/dashboard/my-games" className="rounded-xl bg-[#c7ff00] px-4 py-2 font-bold">حجوزاتي</Link>
          <button type="button" onClick={() => { this.setState({ failed: false }); this.props.onRecover?.(); }}
            className="rounded-xl border border-purple-300 px-4 py-2 font-bold">إعادة فتح النافذة</button>
        </div>
      </div>
    );
  }
}
