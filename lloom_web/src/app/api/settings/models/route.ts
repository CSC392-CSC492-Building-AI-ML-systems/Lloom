import { NextResponse } from "next/server";
import {
    getModelSettings,
    removeModelCredentials,
    saveModelSettings,
    settingsFailure,
} from "@/lib/api/settings";
import { invalidSettingsError } from "@/lib/api/settings-contract";
export const runtime = "nodejs";
const headers = { "Cache-Control": "no-store" };

export async function GET() {
    try {
        return NextResponse.json(await getModelSettings(), { headers });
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

export async function PUT(request: Request) {
    let body: unknown;
    try {
        body = await request.json();
    } catch {
        return NextResponse.json(
            {
                detail: invalidSettingsError,
            },
            { status: 422, headers },
        );
    }
    try {
        return NextResponse.json(await saveModelSettings(body), { headers });
    } catch (error) {
        const { status, detail } = settingsFailure(error);
        return NextResponse.json({ detail }, { status, headers });
    }
}

export async function DELETE() {
    try {
        await removeModelCredentials();
        return new NextResponse(null, { status: 204, headers });
    } catch (error) {
        const { status, detail } = settingsFailure(error);
        return NextResponse.json({ detail }, { status, headers });
    }
}
