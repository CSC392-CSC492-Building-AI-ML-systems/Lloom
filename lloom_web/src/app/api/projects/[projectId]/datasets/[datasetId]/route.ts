import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { ApiError, requestJson } from "@/lib/api/client";

export const runtime = "nodejs";
const headers = { "Cache-Control": "no-store, private" };

export async function DELETE(
    _request: Request,
    context: { params: Promise<{ projectId: string; datasetId: string }> },
) {
    const { projectId, datasetId } = await context.params;
    try {
        await requestJson(
            `/projects/${encodeURIComponent(projectId)}/datasets/${encodeURIComponent(datasetId)}`,
            { method: "DELETE", cache: "no-store" },
        );
        revalidatePath(`/projects/${encodeURIComponent(projectId)}`);
        revalidatePath(`/projects/${encodeURIComponent(projectId)}/runs/new`);
        return new Response(null, { status: 204, headers });
    } catch (error) {
        const status =
            error instanceof ApiError
                ? (error.status ?? (error.kind === "timeout" ? 504 : 502))
                : 500;
        const detail = error instanceof ApiError ? error.message : "Unable to delete this dataset.";
        return NextResponse.json({ detail }, { status, headers });
    }
}
