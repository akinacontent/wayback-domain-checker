import { NextRequest, NextResponse } from "next/server";
import { checkDomain } from "@/lib/wayback";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const domains = Array.isArray(body?.domains) ? body.domains : [];

    if (!domains.length) {
      return NextResponse.json({ error: "No domains provided" }, { status: 400 });
    }

    const cleaned: string[] = domains
      .map((x: unknown) => String(x || "").trim())
      .filter(Boolean)
      .slice(0, 50);

    const results = await Promise.all(
      cleaned.map((domain: string) => checkDomain(domain))
    );

    return NextResponse.json({ results });
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: "Server error" }, { status: 500 });
  }
}