import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { ApiError, requestJson } from "@/lib/api/client";

export const runtime = "nodejs";
const headers = { "Cache-Control": "no-store, private" };

function failure(error: unknown, fallback: string) {
    const status =
        error instanceof ApiError ? (error.status ?? (error.kind === "timeout" ? 504 : 502)) : 500;
    const detail = error instanceof ApiError ? error.message : fallback;
    return NextResponse.json({ detail }, { status, headers });
}

export async function PATCH(request: Request, context: { params: Promise<{ projectId: string }> }) {
    const { projectId } = await context.params;
    let body: unknown;
    try {
        body = await request.json();
    } catch {
        return NextResponse.json({ detail: "Invalid project details." }, { status: 422, headers });
    }

    try {
        const updated = await requestJson(`/projects/${encodeURIComponent(projectId)}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
            cache: "no-store",
        });
        revalidatePath("/");
        revalidatePath(`/projects/${encodeURIComponent(projectId)}`);
        return NextResponse.json(updated, { headers });
    } catch (error) {
        return failure(error, "Unable to save project details.");
    }
}

export async function DELETE(
    _request: Request,
    context: { params: Promise<{ projectId: string }> },
) {
    const { projectId } = await context.params;
    try {
        await requestJson(`/projects/${encodeURIComponent(projectId)}`, {
            method: "DELETE",
            cache: "no-store",
        });
        revalidatePath("/");
        revalidatePath(`/projects/${encodeURIComponent(projectId)}`);
        return new Response(null, { status: 204, headers });
    } catch (error) {
        return failure(error, "Unable to delete the project.");
    }
}
