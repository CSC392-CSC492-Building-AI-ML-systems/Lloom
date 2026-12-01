import "server-only";
import { cache } from "react";
import { ApiError, requestJson } from "./client";
import { runFieldErrors, runFromApi } from "./run-contract";
import type { RunDetail } from "./run-contract";
import { activeStatus, jobFromApi, publicRun, retryableStatus } from "./execution-contract";
import type { ExecutionIntent } from "./execution-contract";

function detail(body: unknown): RunDetail {
    const run = runFromApi(body);
    if (!run) throw new ApiError("The backend returned an invalid run response.", "response");
    return publicRun(run);
}
export const getRun = cache(async (id: string) => {
    try {
        return detail(await requestJson(`/runs/${encodeURIComponent(id)}`, { cache: "no-store" }));
    } catch (error) {
        // SSR errors are logged by Next; discard raw backend payloads before throwing.
        throw new ApiError(
            "Unable to retrieve run data. Check the backend and try again.",
            error instanceof ApiError ? error.kind : "response",
            error instanceof ApiError ? error.status : undefined,
        );
    }
});

export async function executeRun(
    projectId: string,
    runId: string,
    intent: ExecutionIntent,
    expectedJobId: string | null,
) {
    const run = await getProjectRun(projectId, runId);
    if ((run.latestJob?.id ?? null) !== expectedJobId)
        throw new ApiError(
            "The execution attempt changed. Refresh status before acting.",
            "http",
            409,
        );
    const eligible =
        intent === "cancel"
            ? activeStatus(run.status)
            : intent === "retry"
              ? retryableStatus(run.status)
              : run.status === "Draft";
    if (!eligible)
        throw new ApiError("This action is unavailable in the current run status.", "http", 409);
    const response = await requestJson(
        `/runs/${encodeURIComponent(runId)}/${intent === "cancel" ? "cancel" : "start"}`,
        { method: "POST", cache: "no-store" },
    );
    if (intent === "cancel") {
        const job = jobFromApi(response);
        if (!job) throw new ApiError("Invalid cancellation response.", "response");
        return job;
    }
    if (
        typeof response !== "object" ||
        response === null ||
        !("jobId" in response) ||
        typeof response.jobId !== "string" ||
        !response.jobId
    )
        throw new ApiError("Invalid start response.", "response");
    return { jobId: response.jobId };
}

export function executionFailure(error: unknown) {
    const status =
        error instanceof ApiError ? (error.status ?? (error.kind === "timeout" ? 504 : 502)) : 500;
    return {
        status,
        body: {
            detail:
                status === 404
                    ? "Run or active job not found."
                    : status === 409
                      ? "The run or attempt changed. Check status before acting."
                      : status === 400
                        ? "Check Model Settings, then retrieve run status."
                        : status === 429
                          ? "Too many analysis requests. Wait before trying again."
                          : "Unable to confirm the execution request. Check status before trying another request.",
        },
        retryAfter: error instanceof ApiError ? error.retryAfter : undefined,
    };
}
export async function getProjectRun(projectId: string, runId: string) {
    const run = await getRun(runId);
    if (run.projectId !== projectId || run.id !== runId)
        throw new ApiError("Run not found for this project.", "http", 404);
    return run;
}
export async function saveDraft(projectId: string, body: unknown, runId?: string) {
    if (runId) {
        const run = await getProjectRun(projectId, runId);
        if (run.status !== "Draft")
            throw new ApiError("Only a Draft run can be edited.", "http", 409);
    }
    const run = detail(
        await requestJson(
            runId
                ? `/runs/${encodeURIComponent(runId)}`
                : `/projects/${encodeURIComponent(projectId)}/runs`,
            {
                method: runId ? "PATCH" : "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(body),
                cache: "no-store",
                timeoutMs: 60_000,
            },
        ),
    );
    if (run.projectId !== projectId || (runId && run.id !== runId))
        throw new ApiError("The backend returned an invalid run response.", "response");
    return run;
}

export async function renameRun(projectId: string, runId: string, name: string) {
    await getProjectRun(projectId, runId);
    const run = detail(
        await requestJson(`/runs/${encodeURIComponent(runId)}/metadata`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ name }),
            cache: "no-store",
        }),
    );
    if (run.projectId !== projectId || run.id !== runId)
        throw new ApiError("The backend returned an invalid run response.", "response");
    return run;
}

export async function removeRun(projectId: string, runId: string) {
    await getProjectRun(projectId, runId);
    await requestJson(`/runs/${encodeURIComponent(runId)}`, {
        method: "DELETE",
        cache: "no-store",
    });
}
export function draftFailure(error: unknown) {
    const status =
        error instanceof ApiError ? (error.status ?? (error.kind === "timeout" ? 504 : 502)) : 500;
    const fields = error instanceof ApiError && status === 422 ? runFieldErrors(error.detail) : {};
    const message =
        status === 400
            ? "Model settings could not be used. Open Model Settings, then try again."
            : status === 404
              ? "Run or project not found."
              : status === 409
                ? "Only a Draft run can be edited. Return to the project to check its status."
                : status === 422
                  ? "Check the highlighted configuration fields."
                  : status === 429
                    ? "Too many draft requests. Wait before trying again."
                    : status === 504
                      ? "The draft request timed out."
                      : "Unable to save the draft. Check the backend and try again.";
    return {
        status,
        retryAfter: error instanceof ApiError ? error.retryAfter : undefined,
        body: { detail: message, fields, modelSettingsRequired: status === 400 },
    };
}
