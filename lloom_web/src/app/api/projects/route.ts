import { NextResponse } from "next/server";
import { ApiError } from "@/lib/api/client";
import {
    configuredRequestBodyLimit,
    forwardUploadRequest,
    UploadTooLargeError,
} from "@/lib/api/client";

export const runtime = "nodejs";
const headers = { "Cache-Control": "no-store, private" };

export async function POST(request: Request) {
    try {
        const limit = await configuredRequestBodyLimit();
        const response = await forwardUploadRequest(request, "/projects", limit);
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
        const status =
            error instanceof ApiError
                ? (error.status ?? (error.kind === "timeout" ? 504 : 502))
                : 500;
        const detail =
            error instanceof ApiError
                ? error.message
                : "Unable to create the project. Check the selected files and try again.";
        return NextResponse.json({ detail }, { status, headers });
    }
}
