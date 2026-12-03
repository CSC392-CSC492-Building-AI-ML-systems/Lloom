"use client";

import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { useMemo, useState } from "react";

import { getConceptCounts, unavailableScores } from "@/lib/results";
import type { ConceptCounts, DatasetSlice, RunResults } from "@/lib/results";
import { useResults } from "./ResultsProvider";
import ResultExports from "./ResultExports";
import {
    conceptHref,
    outlierHref,
    readResultQuery,
    resetResultQuery,
    updateResultQuery,
} from "./results-navigation";
import ConceptOverviewChart from "./ConceptOverviewChart";
import ConceptMatrix from "./ConceptMatrix";
import OutlierDetails from "./OutlierDetails";
import { formatUsdCost } from "@/fixtures/run-costs";
import type { RunCosts } from "@/fixtures/run-costs";
import type { RunDetail } from "@/lib/api/run-contract";

const linkClass =
    "inline-flex min-h-11 items-center justify-center rounded-[8px] border border-outline bg-surface px-5 text-[15px] text-primary hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary";
const cardClass = "min-w-0 rounded-[14px] border border-outline bg-surface p-5 md:p-6";

export default function ConceptExplorer() {
    const {
        project,
        runId,
        results,
        status,
        temporary,
        name,
        estimatedCost,
        actualCost,
        source,
        model,
        configuration,
    } = useResults();
    return (
        <div className="space-y-6">
            <nav aria-label="Breadcrumb" className="text-[15px]">
                <ol className="flex flex-wrap gap-x-2 gap-y-1">
                    <li>
                        <Link
                            href="/"
                            className="rounded text-primary hover:underline focus-visible:outline-2 focus-visible:outline-primary"
                        >
                            Projects
                        </Link>
                    </li>
                    <li className="min-w-0">
                        <span aria-hidden="true" className="mr-2">
                            /
                        </span>
                        <Link
                            prefetch={false}
                            href={`/projects/${project.id}`}
                            className="rounded text-primary hover:underline focus-visible:outline-2 focus-visible:outline-primary"
                        >
                            {project.name}
                        </Link>
                    </li>
                    <li aria-current="page" className="min-w-0 break-words text-content-secondary">
                        <span aria-hidden="true" className="mr-2">
                            /
                        </span>
                        {name}
                    </li>
                </ol>
            </nav>
            {status === "Completed" && results ? (
                <ExplorerContent
                    key={`${runId}:${results.textColumn}`}
                    source={source}
                    model={model}
                    configuration={configuration}
                    results={results}
                    estimatedCost={estimatedCost}
                    actualCost={actualCost}
                    datasetName={
                        project.datasets.find((dataset) => dataset.id === results.datasetId)
                            ?.name ?? results.datasetId
                    }
                />
            ) : (
                <section className={cardClass}>
                    <h1 className="text-2xl font-medium">
                        {!status
                            ? "Temporary results unavailable"
                            : status !== "Completed"
                              ? "Results are not ready"
                              : "Results preview unavailable"}
                    </h1>
                    <p className="mt-3 text-content-secondary">
                        {!status
                            ? "The temporary run no longer exists in memory. Refreshing or leaving the project resets temporary runs; no results have been recovered or generated."
                            : status !== "Completed"
                              ? `This run is ${status.toLowerCase()}. Only completed runs can display results.`
                              : "No curated result fixture supports this dataset and text-column combination. No unrelated results have been substituted."}
                    </p>
                    <div className="mt-5 flex flex-wrap gap-3">
                        <Link
                            prefetch={false}
                            href={`/projects/${project.id}`}
                            className={linkClass}
                        >
                            Back to Project
                        </Link>
                        {temporary && (
                            <Link
                                href={`/projects/${project.id}/runs/${encodeURIComponent(runId)}/progress`}
                                className={linkClass}
                            >
                                View Progress
                            </Link>
                        )}
                    </div>
                </section>
            )}
        </div>
    );
}

function ExplorerContent({
    results,
    datasetName,
    estimatedCost,
    actualCost,
    source,
    model,
    configuration,
}: {
    results: RunResults;
    datasetName: string;
    source: "demo" | "backend";
    model?: { provider: string; model: string } | null;
    configuration?: RunDetail["configuration"];
} & RunCosts) {
    const search = useSearchParams();
    const { projectId } = useParams<{ projectId: string }>();
    const { project } = useResults();
    const filters = readResultQuery(search, results);
    const groupingId = filters.groupingId;
    const getHref = (row: ConceptCounts, slice?: DatasetSlice) =>
        conceptHref(projectId, results.runId, row.id, groupingId, slice?.id ?? "all");
    const [notice, setNotice] = useState("");
    const rows = useMemo(() => getConceptCounts(results), [results]);
    const missing = useMemo(() => unavailableScores(results), [results]);
    function getOutlierHref(sliceId = "all") {
        return outlierHref(projectId, results.runId, groupingId, sliceId);
    }
    const summary = [
        ["Documents analyzed", results.documents.length.toLocaleString("en-US")],
        ["Concepts generated", String(results.concepts.length)],
        ["Dataset", datasetName],
    ];
    if (search.get("outliers") === "1") {
        return (
            <div className="space-y-6">
                <nav aria-label="Breadcrumb" className="text-[15px]">
                    <ol className="flex flex-wrap gap-x-2 gap-y-1">
                        <li>
                            <Link href="/" className="text-primary hover:underline">
                                Projects
                            </Link>
                        </li>
                        <li>
                            <Link
                                prefetch={false}
                                href={`/projects/${encodeURIComponent(project.id)}`}
                                className="text-primary hover:underline"
                            >
                                {project.name}
                            </Link>
                        </li>
                        <li aria-current="page" className="text-content-secondary">
                            {`${name} / Outlier Details`}
                        </li>
                    </ol>
                </nav>
                <OutlierDetails results={results} />
            </div>
        );
    }
    return (
        <>
            <div className="flex flex-wrap items-center justify-between gap-5">
                <div>
                    <h1 className="text-2xl font-medium md:text-[30px]">Concept Explorer</h1>
                    <p className="mt-1 text-[15px] text-content-secondary">
                        Explore generated concepts and how they appear across your dataset.
                    </p>
                </div>
                <div className="flex items-center gap-5">
                    <span className="rounded-full bg-success-surface px-5 py-1.5 text-[13px] text-success">
                        Completed
                    </span>
                    {source === "backend" ? (
                        <Link
                            prefetch={false}
                            className={linkClass}
                            href={`/projects/${encodeURIComponent(projectId)}/runs/${encodeURIComponent(results.runId)}/settings`}
                        >
                            Run Settings
                        </Link>
                    ) : (
                        <span className="text-sm text-content-secondary">Fixture results</span>
                    )}
                </div>
            </div>
            <p className="text-[13px] text-content-secondary">
                {source === "demo"
                    ? "Illustrative fixture preview. Documents, concepts, scores, evidence, and metadata are synthetic examples, not actual model output."
                    : "Persisted backend results. Counts use analyzed documents after preprocessing; scoring coverage identifies unavailable scores."}
            </p>
            <dl aria-label="Results summary" className="grid gap-6 sm:grid-cols-3">
                {summary.map(([label, value]) => (
                    <div
                        key={label}
                        className="min-w-0 rounded-[14px] border border-outline bg-surface p-5"
                    >
                        <dt className="text-[13px] text-content-secondary">{label}</dt>
                        <dd
                            className={`mt-1.5 break-words font-medium ${label === "Dataset" ? "text-xl" : "text-[28px]"}`}
                        >
                            {value}
                        </dd>
                    </div>
                ))}
            </dl>
            {missing.unavailable > 0 && (
                <section aria-label="Unavailable scores" className={`${cardClass} border-danger`}>
                    <p className="text-[15px]">
                        <strong className="font-medium text-danger">
                            {missing.unavailable.toLocaleString("en-US")} of{" "}
                            {missing.expected.toLocaleString("en-US")} scores (
                            {Math.round((100 * missing.unavailable) / missing.expected)}%) are
                            unavailable
                        </strong>{" "}
                        because the model call failed. Those documents are shown as Unscored, not as
                        non-matches. Retry the run if this is too many.
                    </p>
                </section>
            )}
            <section aria-label="Run costs" className={cardClass}>
                <dl className="grid gap-4 sm:grid-cols-2">
                    <div>
                        <dt className="text-sm text-content-secondary">Estimated cost (USD)</dt>
                        <dd className="mt-1 text-lg font-medium">
                            {formatUsdCost(estimatedCost, true)}
                        </dd>
                    </div>
                    <div>
                        <dt className="text-sm text-content-secondary">
                            {source === "demo"
                                ? "Actual cost (USD)"
                                : "Recorded spend, all attempts (USD)"}
                        </dt>
                        <dd className="mt-1 text-lg font-medium">{formatUsdCost(actualCost)}</dd>
                    </div>
                </dl>
                <p className="mt-3 text-sm text-content-secondary">
                    {source === "demo"
                        ? "Estimates are illustrative fixtures. No expenditure is measured by this demonstration."
                        : "Includes failed and cancelled attempts. Calls interrupted by an error or a server restart may not be recorded. Estimates may be outdated."}
                </p>
            </section>
            {source === "backend" && (
                <>
                    <p className="text-sm text-content-secondary">
                        Last recorded execution model:{" "}
                        {model ? `${model.provider} · ${model.model}` : "Not recorded"}.{" "}
                        <Link
                            prefetch={false}
                            className="text-primary underline"
                            href={`/projects/${encodeURIComponent(projectId)}/runs/${encodeURIComponent(results.runId)}/progress`}
                        >
                            Execution Summary
                        </Link>
                    </p>
                    <ResultExports projectId={projectId} runId={results.runId} />
                    {configuration && (
                        <details className="rounded-[14px] border border-outline bg-surface p-5">
                            <summary className="cursor-pointer text-sm font-medium text-primary">
                                Saved run configuration
                            </summary>
                            <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-2">
                                {[
                                    ["Text column", configuration.textColumn],
                                    [
                                        "Document ID column",
                                        configuration.documentIdColumn || "Generated by backend",
                                    ],
                                    ["Target concepts", configuration.targetConcepts],
                                    ["Synthesis rounds", String(configuration.synthesisRounds)],
                                    [
                                        "Automatic review",
                                        configuration.automaticReview ? "On" : "Off",
                                    ],
                                    ["Seed phrase", configuration.seedPhrase || "None"],
                                ].map(([label, value]) => (
                                    <div key={label}>
                                        <dt className="text-content-secondary">{label}</dt>
                                        <dd className="mt-1 whitespace-pre-wrap break-words">
                                            {value}
                                        </dd>
                                    </div>
                                ))}
                            </dl>
                        </details>
                    )}
                </>
            )}
            <p
                role="status"
                aria-live="polite"
                aria-atomic="true"
                className="text-sm text-content-secondary empty:hidden"
            >
                {notice}
            </p>
            {filters.error ? (
                <section className={cardClass}>
                    <h2 className="text-xl font-medium text-danger">Invalid result filters</h2>
                    <p role="alert" className="mt-3 text-content-secondary">
                        {filters.error}
                    </p>
                    <button
                        type="button"
                        onClick={() => resetResultQuery(results)}
                        className={`${linkClass} mt-4`}
                    >
                        Reset filters
                    </button>
                </section>
            ) : !results.concepts.length || !results.documents.length ? (
                <section className={cardClass}>
                    <h2 className="text-xl font-medium">No concepts to explore</h2>
                    <p className="mt-3 text-content-secondary">
                        This result has no active concepts or analyzed documents. No chart values
                        have been invented.
                    </p>
                </section>
            ) : (
                <>
                    <section aria-labelledby="concept-overview-heading" className={cardClass}>
                        <h2
                            id="concept-overview-heading"
                            className="border-l-[3px] border-primary pl-2.5 text-xl font-medium text-primary"
                        >
                            Concept Overview
                        </h2>
                        <p className="mt-3 text-[15px] text-content-secondary">
                            Number of documents matching each generated concept, with Outlier shown
                            separately.
                        </p>
                        <ConceptOverviewChart
                            totalDocuments={results.documents.length}
                            rows={rows}
                            getConceptHref={(row) => getHref(row)}
                            getOutlierHref={() => getOutlierHref()}
                        />
                        <p className="mt-3 text-xs text-content-secondary">
                            Confirmed prevalence divides matches by all analyzed documents. Coverage
                            shows known scores / analyzed documents; unscored documents remain
                            unknown, not confirmed non-matches.
                        </p>
                        <p className="mt-4 text-[13px] text-content-secondary">
                            {results.concepts.length} generated concepts are shown alongside
                            Outlier. Documents can match multiple concepts; bars are not mutually
                            exclusive.
                        </p>
                        <p className="mt-1 text-[13px] text-content-secondary">
                            Matches use the reported threshold {results.matchThreshold}. Scores are
                            ordinal, not probabilities. Outliers have complete scores and match no
                            concept; missing scores are not treated as zero.
                        </p>
                    </section>
                    <ConceptMatrix
                        results={results}
                        rows={rows}
                        groupingId={groupingId}
                        onGroupingChange={(id) => {
                            updateResultQuery({
                                groupBy: id,
                                slice: null,
                                view: null,
                                q: null,
                                sort: null,
                                page: null,
                            });
                            setNotice(
                                id === "all"
                                    ? "Matrix now shows All Documents."
                                    : `Matrix now groups by ${results.groupings.find((g) => g.id === id)?.label ?? id}.`,
                            );
                        }}
                        getConceptHref={getHref}
                        getOutlierHref={(slice) => getOutlierHref(slice.id)}
                    />
                </>
            )}
        </>
    );
}
