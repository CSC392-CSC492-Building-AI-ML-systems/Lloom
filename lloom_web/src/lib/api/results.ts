import "server-only";
import { cache } from "react";
import { ApiError, requestJson, requestResponse } from "./client";
import { getProjectRun } from "./runs";
import { resultsFromApi } from "./results-contract";

export function resultFailure(error: unknown, scope: "results" | "export" = "results") {
    const status =
        error instanceof ApiError ? (error.status ?? (error.kind === "timeout" ? 504 : 502)) : 502;
    const detail =
        status === 404
            ? "Run or results not found for this project."
            : status === 409
              ? "Results are not available. Open the execution summary to check this run."
              : scope === "export" && error instanceof ApiError && error.kind === "response"
                ? "The backend returned an invalid export response. Contact the backend developer."
                : error instanceof ApiError && error.kind === "response"
                  ? "Result data cannot be interpreted reliably. Check for duplicate document IDs or invalid result records, then contact the backend developer."
                  : "Unable to retrieve results or export. Check the backend and try again.";
    return { status, detail };
}
export const getProjectResults = cache(async (projectId: string, runId: string) => {
    try {
        const run = await getProjectRun(projectId, runId);
        if (run.status !== "Completed") throw new ApiError("Results unavailable", "http", 409);
        const results = resultsFromApi(
            await requestJson(`/runs/${encodeURIComponent(runId)}/results`, { cache: "no-store" }),
        );
        if (
            !results ||
            results.runId !== runId ||
            results.projectId !== projectId ||
            results.datasetId !== run.datasetId ||
            results.textColumn !== run.configuration.textColumn
        )
            throw new ApiError("Invalid result data", "response");
        return { run, results };
    } catch (error) {
        const failure = resultFailure(error);
        throw new ApiError(
            failure.detail,
            error instanceof ApiError ? error.kind : "response",
            failure.status,
        );
    }
});
export async function getExport(projectId: string, runId: string, format: "csv" | "json") {
    const run = await getProjectRun(projectId, runId);
    if (run.status !== "Completed") throw new ApiError("Results unavailable", "http", 409);
    const response = await requestResponse(
        `/runs/${encodeURIComponent(runId)}/export?format=${format}`,
        { cache: "no-store", timeoutMs: 60000 },
    );
    if (!response.ok) {
        await response.body?.cancel();
        throw new ApiError("Export unavailable", "http", response.status);
    }
    const type = response.headers.get("content-type") ?? "";
    const disposition = response.headers.get("content-disposition") ?? "";
    // Known backend contract, including its attachment name; never accept HTML.
    if (
        type.toLowerCase().split(";")[0].trim() !==
            (format === "csv" ? "text/csv" : "application/json") ||
        disposition !== `attachment; filename="run-${runId}.${format}"`
    ) {
        await response.body?.cancel();
        throw new ApiError("Invalid export response", "response");
    }
    return response;
}
