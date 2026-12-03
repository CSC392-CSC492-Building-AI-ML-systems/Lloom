import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { executionFailure, renameRun } from "@/lib/api/runs";

export const runtime = "nodejs";
const headers = { "Cache-Control": "no-store, private" };

export async function PATCH(
    request: Request,
    context: { params: Promise<{ projectId: string; runId: string }> },
) {
    const { projectId, runId } = await context.params;
    let body: unknown;
    try {
        body = await request.json();
    } catch {
        return NextResponse.json({ detail: "Enter a run name." }, { status: 422, headers });
    }
    const record =
        typeof body === "object" && body !== null ? (body as Record<string, unknown>) : null;
    if (
        !record ||
        typeof record.name !== "string" ||
        !record.name.trim() ||
        Object.keys(record).length !== 1
    )
        return NextResponse.json({ detail: "Enter a run name." }, { status: 422, headers });
    try {
        const run = await renameRun(projectId, runId, record.name.trim());
        revalidatePath(`/projects/${encodeURIComponent(projectId)}`);
        revalidatePath(
            `/projects/${encodeURIComponent(projectId)}/runs/${encodeURIComponent(runId)}`,
        );
        return NextResponse.json(run, { headers });
    } catch (error) {
        const failure = executionFailure(error);
        return NextResponse.json(failure.body, { status: failure.status, headers });
    }
}
