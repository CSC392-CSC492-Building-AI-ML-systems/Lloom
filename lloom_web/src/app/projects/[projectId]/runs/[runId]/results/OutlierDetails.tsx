"use client";

import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { getConceptCounts, documentInSlice, getResultsIndex } from "@/lib/results";
import type { RunResults } from "@/lib/results";
import { useResults } from "./ResultsProvider";
import { updateResultQuery } from "./results-navigation";
import DocumentDetails from "./concepts/[conceptId]/DocumentDetails";

const cardClass = "rounded-[14px] border border-outline bg-surface p-5 md:p-6";

export default function OutlierDetails({ results }: { results: RunResults }) {
    const { projectId } = useParams<{ projectId: string }>();
    const search = useSearchParams();
    const { project, runId, name, source } = useResults();
    const groupingId = search.get("groupBy") ?? "all";
    const grouping = results.groupings.find((item) => item.id === groupingId);
    const sliceId = search.get("slice") ?? "all";
    const slice =
        sliceId === "all" ? undefined : grouping?.slices.find((item) => item.id === sliceId);
    const index = getResultsIndex(results);
    const outliers = getConceptCounts(results).find((row) => row.kind === "outlier");
    const documents = (outliers?.documentIds ?? []).flatMap((id) => {
        const document = index.documents.get(id);
        return document && (!slice || documentInSlice(document, slice)) ? [document] : [];
    });
    const selectedIds = search.getAll("document");
    const selectedDocument =
        selectedIds.length === 1 ? index.documents.get(selectedIds[0]) : undefined;
    const datasetName =
        project.datasets.find((dataset) => dataset.id === results.datasetId)?.name ??
        results.datasetId;
    const backHref = `/projects/${encodeURIComponent(projectId)}/runs/${encodeURIComponent(runId)}/results?${new URLSearchParams({ groupBy: groupingId, slice: sliceId })}`;

    return (
        <section className={cardClass} aria-labelledby="outlier-details-heading">
            <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                    <p className="text-sm text-content-secondary">
                        {grouping && slice ? `${grouping.label} · ${slice.label}` : "All Documents"}
                    </p>
                    <h1 id="outlier-details-heading" className="mt-1 text-2xl font-medium">
                        Outlier Details
                    </h1>
                    <p className="mt-2 max-w-3xl text-[15px] text-content-secondary">
                        Outliers have complete scores for every active concept and match none at the
                        run threshold. Documents with unavailable scores are excluded. Outlier is a
                        derived category, not a generated concept.
                    </p>
                </div>
                <Link
                    prefetch={false}
                    href={backHref}
                    className="inline-flex min-h-11 items-center rounded-[8px] border border-outline px-4 text-primary hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-primary"
                >
                    Back to Concept Explorer
                </Link>
            </div>
            <h2 className="mt-6 text-lg font-medium">
                {documents.length.toLocaleString("en-US")} qualifying{" "}
                {documents.length === 1 ? "document" : "documents"}
            </h2>
            {documents.length ? (
                <ul className="mt-3 divide-y divide-outline rounded-lg border border-outline">
                    {documents.map((document) => (
                        <li key={document.id}>
                            <button
                                type="button"
                                onClick={() => updateResultQuery({ document: document.id })}
                                className="block min-h-16 w-full rounded-lg px-4 py-3 text-left hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-primary"
                            >
                                <span className="block font-medium">Document {document.id}</span>
                                <span className="mt-1 block line-clamp-2 text-sm text-content-secondary">
                                    {document.text || "No document text is available."}
                                </span>
                            </button>
                        </li>
                    ))}
                </ul>
            ) : (
                <p className="mt-3 rounded-lg bg-surface-subtle px-4 py-5 text-content-secondary">
                    There are no qualifying outlier documents in this view.
                </p>
            )}
            {selectedIds.length > 0 && (
                <DocumentDetails
                    results={results}
                    documentValues={selectedIds}
                    runName={name}
                    datasetName={datasetName}
                    onClose={() => updateResultQuery({ document: null }, true)}
                    source={source}
                />
            )}
            {selectedIds.length > 1 && (
                <p role="alert" className="mt-3 text-sm text-danger">
                    Only one document can be opened at a time.
                </p>
            )}
            {selectedIds.length === 1 && !selectedDocument && (
                <p role="alert" className="mt-3 text-sm text-danger">
                    This document is not available in the current results.
                </p>
            )}
        </section>
    );
}
