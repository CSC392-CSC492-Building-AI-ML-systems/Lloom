import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import {
    draftFailure,
    saveDraft,
    getProjectRun,
    executionFailure,
    removeRun,
} from "@/lib/api/runs";
export const runtime = "nodejs";
const headers = { "Cache-Control": "no-store" };
export async function GET(
    _request: Request,
    context: { params: Promise<{ projectId: string; runId: string }> },
) {
    const { projectId, runId } = await context.params;
    try {
        return NextResponse.json(await getProjectRun(projectId, runId), { headers });
    } catch (error) {
        const failure = executionFailure(error);
        return NextResponse.json(failure.body, { status: failure.status, headers });
    }
}
export async function PATCH(
    request: Request,
    context: { params: Promise<{ projectId: string; runId: string }> },
) {
    const { projectId, runId } = await context.params;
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
        return NextResponse.json(await saveDraft(projectId, body, runId), { headers });
    } catch (error) {
        const failure = draftFailure(error);
        return NextResponse.json(failure.body, { status: failure.status, headers });
    }
}

export async function DELETE(
    _request: Request,
    context: { params: Promise<{ projectId: string; runId: string }> },
) {
    const { projectId, runId } = await context.params;
    try {
        await removeRun(projectId, runId);
        revalidatePath(`/projects/${encodeURIComponent(projectId)}`);
        revalidatePath(
            `/projects/${encodeURIComponent(projectId)}/runs/${encodeURIComponent(runId)}`,
        );
        return new Response(null, { status: 204, headers });
    } catch (error) {
        const failure = executionFailure(error);
        return NextResponse.json(failure.body, { status: failure.status, headers });
    }
}
