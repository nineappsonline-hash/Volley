import { NextResponse } from "next/server";

// New card checkouts are disabled. Existing payment callbacks and reconciliation remain available.
export async function POST() {
  return NextResponse.json({ error: "Card payments are unavailable. Please use InstaPay or a mobile wallet." }, { status: 410 });
}
