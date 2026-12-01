import { NextResponse } from "next/server";
import { draftFailure, saveDraft } from "@/lib/api/runs";
export const runtime = "nodejs";
const headers = { "Cache-Control": "no-store" };
export async function POST(request: Request, context: { params: Promise<{ projectId: string }> }) {
    const { projectId } = await context.params;
    let body: unknown;
    try {
        body = await request.json();
    } catch {
        return NextResponse.json(
            { detail: "Invalid run configuration." },
            { status: 422, headers },
        );
    }
    try {
        return NextResponse.json(await saveDraft(projectId, body), { status: 201, headers });
    } catch (error) {
        const failure = draftFailure(error);
        return NextResponse.json(failure.body, {
            status: failure.status,
            headers: failure.retryAfter
                ? { ...headers, "Retry-After": failure.retryAfter }
                : headers,
        });
    }
}
