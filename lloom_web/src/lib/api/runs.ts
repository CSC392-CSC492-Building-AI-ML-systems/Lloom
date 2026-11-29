import "server-only";
import { cache } from "react";
import { ApiError, requestJson } from "./client";
import { runFieldErrors, runFromApi } from "./run-contract";
import type { RunDetail } from "./run-contract";

function detail(body: unknown): RunDetail {
    const run = runFromApi(body);
    if (!run) throw new ApiError("The backend returned an invalid run response.", "response");
    return run;
}
export const getRun = cache(async (id: string) =>
    detail(await requestJson(`/runs/${encodeURIComponent(id)}`, { cache: "no-store" })),
);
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
                  : status === 504
                    ? "The draft request timed out."
                    : "Unable to save the draft. Check the backend and try again.";
    return { status, body: { detail: message, fields, modelSettingsRequired: status === 400 } };
}
