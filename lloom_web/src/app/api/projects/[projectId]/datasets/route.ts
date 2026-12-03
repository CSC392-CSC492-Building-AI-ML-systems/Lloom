import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import {
    ApiError,
    configuredRequestBodyLimit,
    forwardUploadRequest,
    UploadTooLargeError,
} from "@/lib/api/client";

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
    try {
        const limit = await configuredRequestBodyLimit();
        const response = await forwardUploadRequest(
            request,
            `/projects/${encodeURIComponent(projectId)}/datasets`,
            limit,
        );
        if (response.ok) {
            revalidatePath(`/projects/${encodeURIComponent(projectId)}`);
            revalidatePath(`/projects/${encodeURIComponent(projectId)}/runs/new`);
        }
        return new NextResponse(response.body, {
            status: response.status,
            headers: {
                ...headers,
                ...(response.headers.get("content-type")
                    ? { "Content-Type": response.headers.get("content-type")! }
                    : {}),
            },
        });
    } catch (error) {
        if (error instanceof UploadTooLargeError)
            return NextResponse.json(
                {
                    detail: "The upload exceeds the configured request size limit. Remove files or choose smaller files and retry.",
                },
                { status: 413, headers },
            );
        return failure(error);
    }
}
