import { NextResponse } from "next/server";

// Retired provider. Historical records remain available for accounting.
export async function POST() {
  return NextResponse.json({ error: "Card payment administration has been retired." }, { status: 410 });
}
