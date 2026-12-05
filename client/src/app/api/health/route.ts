import { NextResponse } from "next/server";

/**
 * Narrow web-layer health endpoint (Part 1 section A3.1). Holds zero business authority.
 */
export async function GET() {
  return NextResponse.json({ status: "ok", layer: "web" }, { status: 200 });
}
