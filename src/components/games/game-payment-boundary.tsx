"use client";
import { Component, type ErrorInfo, type ReactNode } from "react";
import Link from "next/link";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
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

  private close = () => {
    this.setState({ failed: false });
    this.props.onRecover?.();
  };

  render() {
    if (!this.state.failed) return this.props.children;
    // The old fallback rendered inline in the game's narrow action column.
    // Keep recovery in an accessible modal with readable text and never urge
    // the player to make a second transfer before checking their booking.
    return (
      <Dialog open onOpenChange={(open) => { if (!open) this.close(); }}>
        <DialogContent className="w-[calc(100vw-2rem)] max-w-md rounded-2xl border border-purple-200 bg-white p-5 text-purple-950 shadow-2xl sm:p-6">
          <DialogHeader className="text-start">
            <DialogTitle className="text-lg font-extrabold">Payment window couldn't open</DialogTitle>
            <DialogDescription className="text-sm leading-relaxed text-purple-800">
              We couldn't display the payment form. If you already uploaded a receipt,
              please check your booking status before trying again.
              Don't transfer money twice.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-2 sm:grid-cols-2">
            <Link href="/dashboard/my-games"
              className="flex min-h-11 items-center justify-center rounded-xl bg-[#c7ff00] px-3 py-2 text-center text-sm font-extrabold text-purple-950">
              My bookings
            </Link>
            <button type="button" onClick={this.close}
              className="min-h-11 rounded-xl border border-purple-300 bg-white px-3 py-2 text-sm font-extrabold text-purple-950">
              Close &amp; try again
            </button>
          </div>
        </DialogContent>
      </Dialog>
    );
  }
}
