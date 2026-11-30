import type { RunDetail, RunStatus } from "./run-contract";

export type JobDetail = NonNullable<RunDetail["latestJob"]>;
export type ExecutionIntent = "start" | "retry" | "cancel";
export const executionStages = ["Distill", "Cluster", "Synthesize", "Score"] as const;
export const activeStatus = (status: RunStatus) => status === "Pending" || status === "Running";
export const retryableStatus = (status: RunStatus) => status === "Failed" || status === "Cancelled";
export function shouldPollRun(run: RunDetail) {
    return activeStatus(run.status) || !!(run.latestJob && run.latestJob.status !== run.status);
}
export function executionStage(step: string | null) {
    if (step === "Review") return "Synthesize";
    return executionStages.find((stage) => stage === step) ?? null;
}

// Exact recognized categories only. Never forward arbitrary exception substrings.
export function safeExecutionError(error: string | null): string | null {
    if (error === null) return null;
    if (error === "Server restarted")
        return "The backend restarted before this attempt finished. Retry explicitly to start again.";
    if (error === "No model configured" || error === "400: No model configured")
        return "No model is configured. Open Model Settings before retrying.";
    const safe = [
        "Authentication failed. Check the API key and account permissions.",
        "The provider rejected the request due to rate or quota limits. Try again later.",
        "Unable to connect to the provider. Check the endpoint and network.",
        "The provider request timed out. Check the provider before retrying.",
        "The model or API endpoint is unavailable. Check the configured model.",
        "The provider returned an invalid response. Check provider compatibility before retrying.",
        "Unable to construct models. Check model configuration and metadata.",
        "The backend restarted before this attempt finished. Retry explicitly to start again.",
        "No model is configured. Open Model Settings before retrying.",
        "Execution failed. Check model settings and backend configuration before retrying.",
        "No concepts were generated. Try again, or change the seed or the dataset.",
        "Most scores failed, so the results would be unreliable. Check the model settings and try again.",
    ];
    return safe.includes(error)
        ? error
        : "Execution failed. Check model settings and backend configuration before retrying.";
}

// Construct an explicit DTO so unexpected raw-error fields cannot cross the boundary.
export function publicJob(job: JobDetail): JobDetail {
    return {
        id: job.id,
        status: job.status,
        step: executionStage(job.step),
        done: job.done,
        total: job.total,
        error: safeExecutionError(job.error),
    };
}
export function publicRun(run: RunDetail): RunDetail {
    return {
        id: run.id,
        name: run.name,
        projectId: run.projectId,
        datasetId: run.datasetId,
        created: run.created,
        status: run.status,
        configuration: run.configuration,
        estimatedCost: run.estimatedCost,
        actualCost: run.actualCost,
        model: run.model ? { provider: run.model.provider, model: run.model.model } : null,
        latestJob: run.latestJob ? publicJob(run.latestJob) : null,
    };
}

export function jobFromApi(value: unknown): JobDetail | undefined {
    if (typeof value !== "object" || value === null || Array.isArray(value)) return;
    const job = value as Record<string, unknown>;
    if (
        typeof job.id !== "string" ||
        !["Pending", "Running", "Completed", "Failed", "Cancelled"].includes(String(job.status)) ||
        (job.step !== null && typeof job.step !== "string") ||
        (job.error !== null && typeof job.error !== "string") ||
        !Number.isInteger(job.done) ||
        Number(job.done) < 0 ||
        !Number.isInteger(job.total) ||
        Number(job.total) < 0
    )
        return;
    return publicJob(job as JobDetail);
}
