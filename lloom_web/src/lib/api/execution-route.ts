import "server-only";
import { NextResponse } from "next/server";
import { executeRun, executionFailure } from "./runs";

// Only the two execution mutations use this narrow boundary. Upstream is bodyless;
// the local body guards user intent against stale pages, not backend configuration.
export async function executionMutation(
    request: Request,
    projectId: string,
    runId: string,
    action: "start" | "cancel",
) {
    const headers = { "Cache-Control": "no-store" };
    let body: unknown;
    try {
        body = await request.json();
    } catch {
        body = null;
    }
    if (
        typeof body !== "object" ||
        body === null ||
        !("intent" in body) ||
        !("expectedJobId" in body) ||
        (body.expectedJobId !== null && typeof body.expectedJobId !== "string") ||
        !(action === "cancel"
            ? body.intent === "cancel"
            : body.intent === "start" || body.intent === "retry")
    )
        return NextResponse.json(
            { detail: "Invalid execution request." },
            { status: 422, headers },
        );
    const intent = body.intent as "start" | "retry" | "cancel";
    try {
        return NextResponse.json(await executeRun(projectId, runId, intent, body.expectedJobId), {
            headers,
        });
    } catch (error) {
        const failure = executionFailure(error);
        return NextResponse.json(failure.body, {
            status: failure.status,
            headers: failure.retryAfter
                ? { ...headers, "Retry-After": failure.retryAfter }
                : headers,
        });
    }
}
