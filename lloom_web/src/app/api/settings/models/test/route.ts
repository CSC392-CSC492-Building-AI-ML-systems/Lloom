import { NextResponse } from "next/server";
import { settingsFailure, testModelSettings } from "@/lib/api/settings";
import { invalidSettingsError } from "@/lib/api/settings-contract";
export const runtime = "nodejs";
const headers = { "Cache-Control": "no-store" };

export async function POST(request: Request) {
    let body: unknown;
    try {
        const text = await request.text();
        body = text ? JSON.parse(text) : undefined;
    } catch {
        return NextResponse.json(
            {
                detail: invalidSettingsError,
            },
            { status: 422, headers },
        );
    }
    try {
        return NextResponse.json(await testModelSettings(body), { headers });
    } catch (error) {
        const { status, detail, retryAfter } = settingsFailure(error);
        return NextResponse.json(
            { detail },
            {
                status,
                headers: retryAfter ? { ...headers, "Retry-After": retryAfter } : headers,
            },
        );
    }
}
