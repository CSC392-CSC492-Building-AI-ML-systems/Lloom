"use client";
import Link from "next/link";
import { useState } from "react";
import { CircleCheck, CircleX, LoaderCircle } from "lucide-react";
import useRunExecution from "@/hooks/useRunExecution";
import ExecutionFeedback from "@/components/ExecutionFeedback";
import {
    activeStatus,
    executionStage,
    executionStages,
    retryableStatus,
    safeExecutionError,
    shouldPollRun,
} from "@/lib/api/execution-contract";
import { formatUsdCost } from "@/fixtures/run-costs";
import { modelLabel, providerLabel } from "@/fixtures/models";
import type { ProjectDetail } from "@/lib/api/types";
import type { RunDetail } from "@/lib/api/run-contract";
import ProgressStages from "./ProgressStages";
import RetryConfirmationDialog from "./RetryConfirmationDialog";

const buttonClass =
    "inline-flex min-h-11 items-center justify-center rounded-[8px] border border-outline bg-surface px-5 text-[15px] text-primary hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-50";
const descriptions = {
    Distill: "Extracting representative text excerpts.",
    Cluster: "Grouping semantically similar excerpts.",
    Synthesize: "Generating and reviewing concepts.",
    Score: "Scoring documents against generated concepts.",
};

export default function BackendRunProgress({
    project,
    initial,
}: {
    project: ProjectDetail;
    initial: RunDetail;
}) {
    const { state, controller } = useRunExecution(initial);
    const [confirmingRetry, setConfirmingRetry] = useState(false);
    const run = state.run;
    const pendingAttempt = !!state.awaitingJobId;
    const job = pendingAttempt ? null : run.latestJob;
    const active = activeStatus(run.status);
    const consistent = !job || job.status === run.status;
    const completed = run.status === "Completed" && !shouldPollRun(run) && !pendingAttempt;
    const stage = executionStage(job?.step ?? null);
    const busy = !!state.mutation || state.uncertain || !!state.readError || pendingAttempt;
    const retryable = retryableStatus(run.status) && !pendingAttempt;
    const cancellationRequested = active && state.cancellationJobId === job?.id;
    const dataset = project.datasets.find((item) => item.id === run.datasetId);
    const projectHref = `/projects/${encodeURIComponent(project.id)}`;
    const activity = pendingAttempt
        ? "Retrieving new attempt"
        : !consistent
          ? "Refreshing attempt metadata"
          : run.status === "Pending"
            ? "Waiting for a worker"
            : run.status === "Running"
              ? (stage ?? "Processing; progress not yet available")
              : `Run ${run.status.toLowerCase()}`;
    const description = pendingAttempt
        ? "The new job has been accepted. Previous attempt progress is hidden until current status is retrieved."
        : run.status === "Failed"
          ? (safeExecutionError(job?.error ?? null) ??
            "Execution failed without a recorded failure category. Check Model Settings before retrying.")
          : run.status === "Cancelled"
            ? "The backend confirmed cancellation. Work already performed may have incurred charges."
            : completed
              ? "The backend confirmed execution completed. Open View Results to explore persisted concepts and document scores."
              : "Progress is reported at operation boundaries. Long operations may appear unchanged; no elapsed time or ETA is available.";
    const Icon = active || pendingAttempt ? LoaderCircle : completed ? CircleCheck : CircleX;
    const summary = [
        ["Run", run.name],
        ["Dataset", dataset?.name ?? "Unavailable dataset"],
        ["Dataset rows", dataset?.rowCount.toLocaleString("en-US") ?? "Not available"],
        ["Target concepts", run.configuration.targetConcepts],
        [
            "Last recorded execution model",
            run.model
                ? `${providerLabel(run.model.provider)} · ${modelLabel(run.model.model)}`
                : "Not yet recorded",
        ],
    ];
    return (
        <div className="space-y-6">
            <nav aria-label="Breadcrumb" className="pt-1 text-sm">
                <Link href="/" className="text-primary hover:underline">
                    Projects
                </Link>
                <span className="mx-2">/</span>
                <Link prefetch={false} href={projectHref} className="text-primary hover:underline">
                    {project.name}
                </Link>
                <span className="mx-2">/</span>
                {run.name}
            </nav>
            <div className="flex flex-wrap items-center justify-between gap-5">
                <div>
                    <h1 className="text-2xl font-medium md:text-[30px]">
                        {pendingAttempt
                            ? "Starting new attempt"
                            : run.status === "Running"
                              ? "Run in Progress"
                              : `Run ${run.status}`}
                    </h1>
                    <p className="mt-1 text-base text-content-secondary">
                        Backend execution status for this persisted run.
                    </p>
                </div>
                <div className="flex flex-wrap items-center gap-5">
                    <span className="rounded-full bg-info-surface px-5 py-1 text-sm text-primary">
                        {pendingAttempt ? "Updating" : run.status}
                    </span>
                    <Link prefetch={false} href={projectHref} className={buttonClass}>
                        Back to Project
                    </Link>
                </div>
            </div>
            <dl
                aria-label="Run summary"
                className="grid min-w-0 gap-5 rounded-[14px] border border-outline bg-surface p-5 sm:grid-cols-2 md:p-6 xl:grid-cols-[1.7fr_1.6fr_1fr_1fr_1fr]"
            >
                {summary.map(([label, value]) => (
                    <div key={label} className="min-w-0">
                        <dt className="text-[13px] text-content-secondary">{label}</dt>
                        <dd className="mt-1.5 break-words text-base font-medium">{value}</dd>
                    </div>
                ))}
            </dl>
            <div className="grid items-stretch gap-6 lg:grid-cols-[minmax(0,850fr)_minmax(0,486fr)]">
                <ProgressStages
                    items={executionStages.map((name) => ({
                        name,
                        description: descriptions[name],
                        status: completed
                            ? "Completed"
                            : pendingAttempt || !consistent
                              ? "Not reported"
                              : stage === name
                                ? run.status === "Running"
                                    ? "In progress"
                                    : retryable
                                      ? run.status
                                      : "Not reported"
                                : "Not reported",
                    }))}
                />
                <section
                    aria-labelledby="current-activity-heading"
                    className="min-w-0 rounded-[14px] border border-outline bg-surface p-5 md:p-6"
                >
                    <h2
                        id="current-activity-heading"
                        className="border-l-[3px] border-primary pl-2.5 text-xl font-medium"
                    >
                        Current Activity
                    </h2>
                    <div className="mt-6 flex items-center gap-3">
                        <Icon
                            aria-hidden="true"
                            size={24}
                            className={
                                active || pendingAttempt
                                    ? "shrink-0 animate-spin motion-reduce:animate-none"
                                    : "shrink-0"
                            }
                        />
                        <h3 className="text-lg font-medium text-primary">{activity}</h3>
                    </div>
                    <p
                        role={run.status === "Failed" && !pendingAttempt ? "alert" : undefined}
                        className="mt-6 text-base text-content-secondary"
                    >
                        {description}
                    </p>
                    {job && consistent && job.total > 0 && (
                        <p className="mt-4 text-sm text-content-secondary">
                            {stage === "Score"
                                ? "Concept scoring tasks completed"
                                : stage
                                  ? "Generation operations completed"
                                  : "Reported progress units"}
                            : {job.done} / {job.total}
                        </p>
                    )}
                    <p className="mt-6 rounded-[9px] bg-info-surface p-4 text-sm text-content-secondary">
                        Stages can repeat across synthesis rounds. Unreported stages are not assumed
                        complete. Model metadata can describe the previous attempt until a retry
                        records its settings.
                    </p>
                    {run.status === "Failed" && (
                        <Link
                            href="/settings/models"
                            target="_blank"
                            rel="noopener noreferrer"
                            className="mt-3 inline-block min-h-11 text-primary underline"
                        >
                            Open Model Settings (new tab)
                        </Link>
                    )}
                </section>
            </div>
            <dl className="grid gap-4 rounded-[14px] border border-outline bg-surface p-5 sm:grid-cols-2">
                <div>
                    <dt className="text-sm text-content-secondary">Saved estimated cost (USD)</dt>
                    <dd className="mt-1 text-lg font-medium">
                        {formatUsdCost(run.estimatedCost, true)}
                    </dd>
                </div>
                <div>
                    <dt className="text-sm text-content-secondary">
                        Reported successful-execution cost (USD)
                    </dt>
                    <dd className="mt-1 text-lg font-medium">
                        {formatUsdCost(pendingAttempt ? null : run.actualCost)}
                    </dd>
                </div>
                <p className="text-xs text-content-secondary sm:col-span-2">
                    No live spending is reported. Failed or cancelled attempts may incur unrecorded
                    charges; a successful retry does not report cumulative spending. Saved estimates
                    may be outdated.
                </p>
            </dl>
            <div className="flex flex-wrap items-start gap-4">
                <div>
                    <button
                        type="button"
                        className={`${buttonClass} border-danger text-danger`}
                        disabled={!active || busy || cancellationRequested}
                        onClick={() => void controller.execute("cancel")}
                    >
                        {cancellationRequested ? "Cancellation requested" : "Cancel Run"}
                    </button>
                    <p className="mt-1 text-xs text-content-secondary">
                        Cancellation is cooperative and does not reverse charges.
                    </p>
                </div>
                {retryable && (
                    <button
                        type="button"
                        className={buttonClass}
                        disabled={busy}
                        onClick={() => setConfirmingRetry(true)}
                    >
                        Retry
                    </button>
                )}
                {run.status === "Draft" && (
                    <Link
                        prefetch={false}
                        href={`/projects/${encodeURIComponent(project.id)}/runs/${encodeURIComponent(run.id)}/review`}
                        className={buttonClass}
                    >
                        Review draft
                    </Link>
                )}
                {completed && (
                    <div>
                        <Link
                            prefetch={false}
                            href={`/projects/${encodeURIComponent(project.id)}/runs/${encodeURIComponent(run.id)}/results`}
                            className={buttonClass}
                        >
                            View Results
                        </Link>
                        <p className="mt-1 text-xs text-content-secondary">
                            Open View Results to explore persisted concepts and document scores.
                        </p>
                    </div>
                )}
            </div>
            <div id="run-progress-status" tabIndex={-1}>
                <ExecutionFeedback state={state} controller={controller} />
            </div>
            {confirmingRetry && retryable && (
                <RetryConfirmationDialog
                    demo={false}
                    estimatedCost={run.estimatedCost}
                    onCancel={() => setConfirmingRetry(false)}
                    onConfirm={() => {
                        setConfirmingRetry(false);
                        void controller.execute("retry");
                    }}
                />
            )}
        </div>
    );
}
