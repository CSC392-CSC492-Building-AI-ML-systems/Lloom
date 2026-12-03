"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { FormEvent } from "react";
import { formatUsdCost } from "@/fixtures/run-costs";
import type { ProjectDetail } from "@/lib/api/types";
import type { RunDetail } from "@/lib/api/run-contract";
import {
    canConfirmRunDeletion,
    duplicateDraftPayload,
    runDeletionFeedback,
    runNameError,
} from "../../run-settings-contract";

const card = "rounded-[14px] border border-outline bg-surface p-5 md:p-6";
const field =
    "mt-2.5 min-h-[51px] w-full rounded-[9px] border border-outline bg-surface px-3.5 text-[15px] text-content focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-60";
const action =
    "inline-flex min-h-11 items-center justify-center rounded-[9px] border border-outline bg-surface px-5 text-[15px] text-primary hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-50";
const danger =
    "inline-flex min-h-11 items-center justify-center rounded-[9px] bg-danger px-5 text-[15px] font-medium text-white hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-danger disabled:cursor-not-allowed disabled:opacity-50";

async function responseDetail(response: Response) {
    try {
        const body: unknown = await response.json();
        if (
            typeof body === "object" &&
            body !== null &&
            "detail" in body &&
            typeof body.detail === "string"
        )
            return body.detail;
    } catch {
        /* use local message */
    }
}

function cost(value: number | null) {
    return value === null ? "Unavailable" : formatUsdCost(value);
}

export default function RunSettingsForm({
    project,
    run,
}: {
    project: ProjectDetail;
    run: RunDetail;
}) {
    const router = useRouter();
    const [name, setName] = useState(run.name);
    const [persistedName, setPersistedName] = useState(run.name);
    const [confirmation, setConfirmation] = useState("");
    const [pending, setPending] = useState<"rename" | "duplicate" | "delete" | null>(null);
    const [error, setError] = useState("");
    const [notice, setNotice] = useState("");
    const path = `/projects/${encodeURIComponent(project.id)}/runs/${encodeURIComponent(run.id)}`;
    const dataset = project.datasets.find((item) => item.id === run.datasetId);
    const active =
        run.status === "Pending" ||
        run.status === "Running" ||
        run.latestJob?.status === "Pending" ||
        run.latestJob?.status === "Running";

    async function rename(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (pending) return;
        const invalid = runNameError(name);
        if (invalid) {
            setError(invalid);
            setNotice("");
            return;
        }
        setPending("rename");
        setError("");
        setNotice("");
        try {
            const response = await fetch(
                `/api/projects/${encodeURIComponent(project.id)}/runs/${encodeURIComponent(run.id)}/metadata`,
                {
                    method: "PATCH",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ name: name.trim() }),
                    cache: "no-store",
                },
            );
            if (!response.ok)
                throw new Error(
                    (await responseDetail(response)) ||
                        (response.status === 404
                            ? "Run not found. Refresh the project."
                            : "Unable to rename the run."),
                );
            const body: unknown = await response.json();
            if (
                typeof body !== "object" ||
                body === null ||
                !("name" in body) ||
                typeof body.name !== "string"
            )
                throw new Error(
                    "The saved run name could not be confirmed. Refresh and check the run.",
                );
            setName(body.name);
            setPersistedName(body.name);
            setNotice("Run name saved.");
            router.refresh();
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : "Unable to rename the run.");
        } finally {
            setPending(null);
        }
    }

    async function duplicate() {
        if (pending) return;
        setPending("duplicate");
        setError("");
        setNotice("");
        try {
            const response = await fetch(`/api/projects/${encodeURIComponent(project.id)}/runs`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(duplicateDraftPayload(run)),
                cache: "no-store",
            });
            const body: unknown = await response.json().catch(() => null);
            if (!response.ok)
                throw new Error(
                    response.status === 400
                        ? "Configure your model and API key in Model Settings before duplicating this run."
                        : (await responseDetail(new Response(JSON.stringify(body)))) ||
                              "Unable to duplicate this run as a draft.",
                );
            if (
                typeof body !== "object" ||
                body === null ||
                !("id" in body) ||
                typeof body.id !== "string" ||
                !("projectId" in body) ||
                body.projectId !== project.id
            )
                throw new Error(
                    "The new draft could not be confirmed. Check the project before retrying.",
                );
            router.push(
                `/projects/${encodeURIComponent(project.id)}/runs/${encodeURIComponent(body.id)}/review`,
            );
        } catch (cause) {
            setError(
                cause instanceof Error ? cause.message : "Unable to duplicate this run as a draft.",
            );
        } finally {
            setPending(null);
        }
    }

    async function remove() {
        if (pending || active || !canConfirmRunDeletion(confirmation, persistedName)) return;
        setPending("delete");
        setError("");
        try {
            const response = await fetch(
                `/api/projects/${encodeURIComponent(project.id)}/runs/${encodeURIComponent(run.id)}`,
                { method: "DELETE", cache: "no-store" },
            );
            if (!response.ok)
                throw new Error(
                    response.status === 409
                        ? runDeletionFeedback(409)
                        : response.status === 404
                          ? runDeletionFeedback(404)
                          : (await responseDetail(response)) ||
                            runDeletionFeedback(response.status),
                );
            router.replace(`/projects/${encodeURIComponent(project.id)}`);
            router.refresh();
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : runDeletionFeedback(500));
        } finally {
            setPending(null);
        }
    }

    const configRows: [string, string][] = [
        ["Text column", run.configuration.textColumn],
        ["ID column", run.configuration.documentIdColumn || "Generated by LLooM"],
        ["Target concepts", run.configuration.targetConcepts],
        ["Seed phrase", run.configuration.seedPhrase || "None"],
        ["Synthesis rounds", String(run.configuration.synthesisRounds)],
        ["Automatic review", run.configuration.automaticReview ? "On" : "Off"],
    ];
    return (
        <div className="mt-6 max-w-[980px] space-y-6">
            <section className={card} aria-labelledby="run-details-heading">
                <h2
                    id="run-details-heading"
                    className="border-l-[5px] border-primary pl-3 text-[23px] font-medium"
                >
                    Run details
                </h2>
                <form onSubmit={rename} className="mt-5" aria-busy={pending === "rename"}>
                    <fieldset disabled={pending !== null} className="space-y-4">
                        <div>
                            <label
                                htmlFor="run-settings-name"
                                className="block text-[15px] font-medium"
                            >
                                Run name
                            </label>
                            <input
                                id="run-settings-name"
                                value={name}
                                aria-invalid={error === "Enter a run name." || undefined}
                                aria-describedby={
                                    error === "Enter a run name." ? "run-name-error" : undefined
                                }
                                onChange={(event) => {
                                    setName(event.target.value);
                                    setError("");
                                    setNotice("");
                                }}
                                className={field}
                            />
                        </div>
                        <button
                            type="submit"
                            disabled={pending !== null}
                            className={`${action} bg-primary text-on-primary`}
                        >
                            {pending === "rename" ? "Saving…" : "Save name"}
                        </button>
                    </fieldset>
                </form>
                {error && (
                    <p id="run-name-error" role="alert" className="mt-3 text-sm text-danger">
                        {error}
                    </p>
                )}
                {notice && (
                    <p role="status" className="mt-3 text-sm text-success">
                        {notice}
                    </p>
                )}
                <dl className="mt-6 grid gap-x-8 gap-y-4 border-t border-outline pt-5 sm:grid-cols-2">
                    {[
                        ["Status", run.status],
                        ["Created", new Date(run.created).toLocaleString()],
                        ["Source dataset", dataset?.name ?? "Unavailable dataset"],
                        [
                            "Recorded model",
                            run.model
                                ? `${run.model.provider} · ${run.model.model}`
                                : "Not recorded",
                        ],
                        ["Estimated cost", cost(run.estimatedCost)],
                        ["Actual cost", cost(run.actualCost)],
                        [
                            "Latest execution",
                            run.latestJob
                                ? `${run.latestJob.status}${run.latestJob.step ? ` · ${run.latestJob.step}` : ""}`
                                : "No execution attempts",
                        ],
                    ].map(([label, value]) => (
                        <div key={label}>
                            <dt className="text-sm text-content-secondary">{label}</dt>
                            <dd className="mt-1 break-words text-[15px] font-medium">{value}</dd>
                        </div>
                    ))}
                </dl>
                {run.latestJob && (
                    <p className="mt-3 text-sm text-content-secondary">
                        Latest attempt progress: {run.latestJob.done.toLocaleString()} of{" "}
                        {run.latestJob.total.toLocaleString()}
                        {run.latestJob.error ? ` · ${run.latestJob.error}` : ""}
                    </p>
                )}
            </section>
            <section className={card} aria-labelledby="configuration-heading">
                <h2
                    id="configuration-heading"
                    className="border-l-[5px] border-primary pl-3 text-[23px] font-medium"
                >
                    Analysis configuration
                </h2>
                <p className="mt-2 text-sm text-content-secondary">
                    {run.status === "Draft"
                        ? "This draft can still be configured."
                        : "Configuration is read-only after a run leaves Draft."}
                </p>
                <dl className="mt-4 grid gap-4 sm:grid-cols-2">
                    {configRows.map(([label, value]) => (
                        <div key={label}>
                            <dt className="text-sm text-content-secondary">{label}</dt>
                            <dd className="mt-1 break-words text-[15px]">{value}</dd>
                        </div>
                    ))}
                </dl>
                {run.status === "Draft" && (
                    <Link prefetch={false} href={`${path}/edit`} className={`${action} mt-5`}>
                        Edit draft configuration
                    </Link>
                )}
            </section>
            <section className={card} aria-labelledby="duplicate-heading">
                <h2
                    id="duplicate-heading"
                    className="border-l-[5px] border-primary pl-3 text-[23px] font-medium"
                >
                    Duplicate as Draft
                </h2>
                <p className="mt-2 text-sm text-content-secondary">
                    Creates a new draft using this dataset and configuration. Estimates are
                    recalculated with your current model settings and may differ. Execution history,
                    costs, concepts, and results are not copied.
                </p>
                <button
                    type="button"
                    onClick={() => void duplicate()}
                    disabled={pending !== null}
                    className={`${action} mt-4`}
                >
                    {pending === "duplicate" ? "Creating draft…" : "Duplicate as Draft"}
                </button>
                {run.status === "Draft" && (
                    <Link
                        prefetch={false}
                        href={`${path}/review`}
                        className={`${action} ml-3 mt-4`}
                    >
                        Review draft
                    </Link>
                )}
            </section>
            <section
                className="rounded-[14px] border border-danger bg-surface p-5 md:p-6"
                aria-labelledby="delete-run-heading"
            >
                <h2 id="delete-run-heading" className="text-[23px] font-medium text-danger">
                    Delete run
                </h2>
                <p className="mt-2 text-sm text-content-secondary">
                    Permanently removes this run, its execution job history, saved session and
                    results. The project and source dataset remain. A dataset can be removed after
                    its final referencing run is deleted.
                </p>
                {active && (
                    <p className="mt-3 text-sm text-content-secondary">
                        Active runs cannot be deleted. Open Progress to check execution or request
                        cancellation.
                    </p>
                )}
                <Link prefetch={false} href={`${path}/progress`} className={`${action} mt-4`}>
                    Open Progress
                </Link>
                <div className="mt-5 max-w-xl">
                    <label htmlFor="confirm-run-name" className="block text-sm font-medium">
                        Type the saved run name to confirm:{" "}
                        <span className="font-semibold">{persistedName}</span>
                    </label>
                    <input
                        id="confirm-run-name"
                        value={confirmation}
                        disabled={pending !== null}
                        onChange={(event) => setConfirmation(event.target.value)}
                        className={field}
                        autoComplete="off"
                    />
                </div>
                <button
                    type="button"
                    onClick={() => void remove()}
                    disabled={
                        pending !== null ||
                        active ||
                        !canConfirmRunDeletion(confirmation, persistedName)
                    }
                    className={`${danger} mt-4`}
                >
                    {pending === "delete" ? "Deleting…" : "Delete run permanently"}
                </button>
            </section>
        </div>
    );
}
