import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { ApiError, requestJson } from "@/lib/api/client";

export const runtime = "nodejs";
const headers = { "Cache-Control": "no-store, private" };

function failure(error: unknown) {
    const status =
        error instanceof ApiError ? (error.status ?? (error.kind === "timeout" ? 504 : 502)) : 500;
    const detail = error instanceof ApiError ? error.message : "Unable to add datasets.";
    return NextResponse.json({ detail }, { status, headers });
}

export async function POST(request: Request, context: { params: Promise<{ projectId: string }> }) {
    const { projectId } = await context.params;
    let form: FormData;
    try {
        form = await request.formData();
    } catch {
        return NextResponse.json(
            { detail: "Unable to read the upload. Select the files again and retry." },
            { status: 400, headers },
        );
    }

    try {
        const added = await requestJson(`/projects/${encodeURIComponent(projectId)}/datasets`, {
            method: "POST",
            body: form,
            cache: "no-store",
            timeoutMs: 60_000,
        });
        revalidatePath(`/projects/${encodeURIComponent(projectId)}`);
        revalidatePath(`/projects/${encodeURIComponent(projectId)}/runs/new`);
        return NextResponse.json(added, { status: 201, headers });
    } catch (error) {
        return failure(error);
    }
}
