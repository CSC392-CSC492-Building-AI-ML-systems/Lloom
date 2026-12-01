import { NextResponse } from "next/server";
import { requestJson } from "@/lib/api/client";

export const runtime = "nodejs";

export async function GET() {
    try {
        const limits = await requestJson("/limits", { cache: "no-store" });
        return NextResponse.json(limits, { headers: { "Cache-Control": "no-store, private" } });
    } catch {
        return NextResponse.json(
            { detail: "Upload limits are temporarily unavailable. Try again shortly." },
            { status: 503, headers: { "Cache-Control": "no-store, private" } },
        );
    }
}
