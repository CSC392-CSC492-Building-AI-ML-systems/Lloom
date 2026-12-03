"use client";
import Link from "next/link";
import type { DatasetFixture } from "@/fixtures/projects";
import type { RunConfiguration } from "../run-configuration";
import { validateConfiguration } from "../run-configuration";
import RunWorkflowSteps from "../RunWorkflowSteps";
import { formatUsdCost } from "@/fixtures/run-costs";
import { modelLabel, providerLabel } from "@/fixtures/models";
import type { RunDetail } from "@/lib/api/run-contract";
const secondaryActionClass =
    "flex min-h-[46px] min-w-[115px] items-center justify-center rounded-[9px] border border-outline bg-surface px-5 text-[15px] font-medium hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary";

function SummaryRows({ rows }: { rows: { label: string; value: string }[] }) {
    return (
        <dl className="mt-4 space-y-3 border-t border-outline pt-4">
            {rows.map(({ label, value }) => (
                <div
                    key={label}
                    className="grid min-w-0 gap-1 text-[15px] sm:grid-cols-[minmax(0,1fr)_minmax(0,1.7fr)] sm:gap-4"
                >
                    <dt>{label}</dt>
                    <dd className="min-w-0 font-medium whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
                        {value}
                    </dd>
                </div>
            ))}
        </dl>
    );
}

export default function RunReview({
    configuration,
    estimatedCost,
    datasets: datasetFixtures,
    projectId,
    configureHref,
    demo = false,
    model,
    notice = "",
    onStart,
    startDisabled = true,
    starting = false,
}: {
    configuration: RunConfiguration;
    estimatedCost: number | null;
    datasets: DatasetFixture[];
    projectId: string;
    configureHref: string;
    demo?: boolean;
    model: RunDetail["model"];
    notice?: string;
    onStart?: () => void;
    startDisabled?: boolean;
    starting?: boolean;
}) {
    const errors = validateConfiguration(configuration, datasetFixtures);
    const valid = Object.keys(errors).length === 0;
    const dataset = datasetFixtures.find((item) => item.id === configuration.datasetId);
    return (
        <div className="mt-5">
            {valid && dataset ? (
                <>
                    <div className="grid items-stretch gap-6 lg:grid-cols-[minmax(0,616fr)_minmax(0,720fr)]">
                        <section
                            aria-labelledby="dataset-summary-heading"
                            className="min-w-0 rounded-[14px] border border-outline bg-surface p-5 md:p-6"
                        >
                            <h2
                                id="dataset-summary-heading"
                                className="border-l-[5px] border-primary pl-3 text-[23px] font-medium"
                            >
                                Dataset summary
                            </h2>
                            <p className="mt-2 text-[15px] text-content-secondary">
                                Confirm the documents LLooM will analyze.
                            </p>
                            <SummaryRows
                                rows={[
                                    { label: "Dataset", value: dataset.name },
                                    {
                                        label: "Documents",
                                        value: dataset.rowCount.toLocaleString("en-US"),
                                    },
                                    { label: "Text column", value: configuration.textColumn },
                                    {
                                        label: "Document ID",
                                        value: configuration.documentIdColumn || "Auto-generated",
                                    },
                                    {
                                        label: "File type",
                                        value: dataset.format,
                                    },
                                ]}
                            />
                        </section>
                        <section
                            aria-labelledby="run-configuration-heading"
                            className="min-w-0 rounded-[14px] border border-outline bg-surface p-5 md:p-6"
                        >
                            <h2
                                id="run-configuration-heading"
                                className="border-l-[5px] border-primary pl-3 text-[23px] font-medium"
                            >
                                Run configuration
                            </h2>
                            <p className="mt-2 text-[15px] text-content-secondary">
                                Review the settings used for concept discovery.
                            </p>
                            <SummaryRows
                                rows={[
                                    {
                                        label: "Target concepts",
                                        value: String(Number(configuration.targetConcepts)),
                                    },
                                    {
                                        label: "Seed phrase",
                                        value:
                                            (demo
                                                ? configuration.seedPhrase.trim()
                                                : configuration.seedPhrase) ||
                                            "None (open-ended discovery)",
                                    },
                                    {
                                        label: "Synthesis rounds",
                                        value: String(configuration.synthesisRounds),
                                    },
                                    {
                                        label: "Automatic concept review",
                                        value: configuration.automaticReview
                                            ? "Enabled"
                                            : "Disabled",
                                    },
                                    {
                                        label: demo
                                            ? "LLM provider (fixture)"
                                            : "Execution provider",
                                        value: model
                                            ? providerLabel(model.provider)
                                            : "Not yet recorded",
                                    },
                                    {
                                        label: demo ? "Default model (fixture)" : "Execution model",
                                        value: model
                                            ? modelLabel(model.model)
                                            : "Selected from effective model settings when execution begins",
                                    },
                                ]}
                            />
                        </section>
                    </div>
                </>
            ) : (
                <section
                    aria-labelledby="invalid-configuration-heading"
                    className="rounded-[14px] border border-outline bg-surface p-5"
                >
                    <h2
                        id="invalid-configuration-heading"
                        className="text-xl font-medium text-danger"
                    >
                        Configuration needs attention
                    </h2>
                    <p className="mt-2 text-content-secondary">
                        Return to Configure Run to correct these selections before continuing.
                    </p>
                    <ul className="mt-3 list-inside list-disc text-sm text-danger">
                        {Object.entries(errors).map(([key, error]) => (
                            <li key={key}>{error}</li>
                        ))}
                    </ul>
                    <Link
                        href={configureHref}
                        className="mt-3 inline-block rounded text-primary underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                    >
                        Edit configuration
                    </Link>
                </section>
            )}
            {!demo && (
                <a
                    href="/settings/models"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-3 inline-block min-h-11 text-primary underline"
                >
                    Open Model Settings (new tab)
                </a>
            )}
            <RunWorkflowSteps currentStep={2} />
            <p className="mt-3 text-sm text-content-secondary">
                {demo
                    ? "Start Run opens a temporary simulation. No backend analysis or model requests will run."
                    : "Starting execution can incur API charges. The backend uses effective model settings when the worker begins; the saved estimate may be outdated."}
            </p>
            <p role="status" aria-live="polite" className="mt-3 text-sm text-content">
                {notice}
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-between gap-4">
                <Link
                    prefetch={false}
                    href={demo ? "/" : `/projects/${encodeURIComponent(projectId)}`}
                    className={secondaryActionClass}
                >
                    Cancel
                </Link>
                <div className="space-y-3">
                    <div aria-live="polite" className="text-sm text-content-secondary">
                        <p>
                            Estimated cost (USD):{" "}
                            <strong className="font-medium text-content">
                                {formatUsdCost(estimatedCost, true)}
                            </strong>
                        </p>
                        <p>
                            {demo
                                ? "Generation and scoring together. Illustrative fixture estimate; no charges occur."
                                : "Saved backend estimate for generation and scoring. Estimates are approximate; changes to model settings may affect execution."}
                        </p>
                        {estimatedCost === null && (
                            <p>
                                {demo
                                    ? "No estimate fixture matches this configuration."
                                    : "Pricing is unavailable for this saved estimate."}
                            </p>
                        )}
                    </div>
                    <div className="flex flex-wrap justify-end gap-3">
                        <Link
                            prefetch={false}
                            href={configureHref}
                            className={secondaryActionClass}
                        >
                            Back
                        </Link>
                        <button
                            type="button"
                            disabled={!valid || (!demo && startDisabled)}
                            onClick={onStart}
                            className="min-h-[46px] min-w-[120px] rounded-[9px] bg-primary px-5 text-[15px] font-medium text-on-primary hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-50"
                        >
                            {starting ? "Starting..." : "Start Run"}
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
}
