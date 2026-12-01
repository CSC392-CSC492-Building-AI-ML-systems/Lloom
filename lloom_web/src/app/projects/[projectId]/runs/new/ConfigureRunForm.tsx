"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import type { FormEvent } from "react";
import DataConfiguration from "./DataConfiguration";
import ConceptGeneration from "./ConceptGeneration";
import { useRunConfiguration } from "./RunConfigurationProvider";
import { validateConfiguration } from "./run-configuration";
import type { RunConfiguration } from "./run-configuration";
import RunWorkflowSteps from "./RunWorkflowSteps";
import { runFieldErrors, runFromApi } from "@/lib/api/run-contract";
import type { AnalysisLimits, ConfigurationErrors } from "./run-configuration";

export default function ConfigureRunForm({
    backend = false,
    runId,
}: {
    backend?: boolean;
    runId?: string;
}) {
    const router = useRouter();
    const { projectId } = useParams<{ projectId: string }>();
    const {
        configuration,
        updateConfiguration,
        selectDataset,
        datasets: datasetFixtures,
        draftQuery,
        draftNotice,
    } = useRunConfiguration();
    const [submitted, setSubmitted] = useState(false);
    const [notice, setNotice] = useState("");
    const [serverErrors, setServerErrors] = useState<ConfigurationErrors>({});
    const [saving, setSaving] = useState(false);
    const [navigating, startNavigation] = useTransition();
    const [ambiguous, setAmbiguous] = useState(false);
    const [modelError, setModelError] = useState(false);
    const [resourceLimits, setResourceLimits] = useState<AnalysisLimits>();
    const operation = useRef<AbortController | null>(null);
    const pending = saving || navigating;
    useEffect(() => {
        if (!backend) return;
        let active = true;
        void fetch("/api/limits", { cache: "no-store" })
            .then((response) => (response.ok ? response.json() : null))
            .then((value: unknown) => {
                if (
                    active &&
                    typeof value === "object" &&
                    value !== null &&
                    "targetConceptsMin" in value &&
                    "targetConceptsMax" in value &&
                    "seedPhraseChars" in value &&
                    Number.isSafeInteger(value.targetConceptsMin) &&
                    Number.isSafeInteger(value.targetConceptsMax) &&
                    Number.isSafeInteger(value.seedPhraseChars)
                ) {
                    setResourceLimits({
                        targetConceptsMin: Number(value.targetConceptsMin),
                        targetConceptsMax: Number(value.targetConceptsMax),
                        seedPhraseChars: Number(value.seedPhraseChars),
                    });
                }
            })
            .catch(() => undefined);
        return () => {
            active = false;
        };
    }, [backend]);
    useEffect(
        () => () => {
            operation.current?.abort();
            operation.current = null;
        },
        [],
    );
    const formRef = useRef<HTMLFormElement>(null);
    const errors = {
        ...(submitted ? validateConfiguration(configuration, datasetFixtures, resourceLimits) : {}),
        ...serverErrors,
    };

    function onChange(patch: Partial<RunConfiguration>) {
        updateConfiguration(patch);
        setServerErrors((current) =>
            Object.fromEntries(Object.entries(current).filter(([field]) => !(field in patch))),
        );
        setNotice("");
    }

    async function handleSubmit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (operation.current || navigating) return;
        setSubmitted(true);
        const validation = validateConfiguration(configuration, datasetFixtures, resourceLimits);
        const firstError = Object.keys(validation)[0];
        if (firstError) {
            setNotice("Check the highlighted configuration fields.");
            const control = formRef.current?.elements.namedItem(firstError);
            // Controls have matching IDs; query within this form to avoid unrelated page elements.
            if (control instanceof HTMLElement) control.focus();
            else formRef.current?.querySelector<HTMLElement>(`#${firstError}`)?.focus();
            return;
        }
        if (!backend) {
            router.push(`/projects/${encodeURIComponent(projectId)}/runs/new/review${draftQuery}`);
            return;
        }
        const controller = new AbortController();
        operation.current = controller;
        setSaving(true);
        setNotice("");
        setServerErrors({});
        setModelError(false);
        setAmbiguous(false);
        try {
            const response = await fetch(
                `/api/projects/${encodeURIComponent(projectId)}/runs${runId ? `/${encodeURIComponent(runId)}` : ""}`,
                {
                    method: runId ? "PATCH" : "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify(configuration),
                    signal: AbortSignal.any([controller.signal, AbortSignal.timeout(70_000)]),
                },
            );
            const body: unknown = await response.json().catch(() => null);
            if (operation.current !== controller) return;
            if (!response.ok) {
                if (response.status === 422) {
                    setServerErrors(
                        runFieldErrors(
                            typeof body === "object" && body !== null && "fields" in body
                                ? body.fields
                                : undefined,
                        ),
                    );
                    setNotice("Check the highlighted configuration fields.");
                } else if (response.status === 400) {
                    setModelError(true);
                    setNotice(
                        "Model settings could not be used. Configure a model, then try again.",
                    );
                } else if (response.status === 409)
                    setNotice(
                        "This run is no longer a Draft. Return to the project to check its status.",
                    );
                else if (response.status === 404) setNotice("Run or project not found.");
                else if (response.status === 429)
                    setNotice(
                        "Too many draft requests. Wait briefly before creating or updating another draft.",
                    );
                else {
                    setNotice("Unable to save the draft. Check the backend and try again.");
                    setAmbiguous(true);
                }
                return;
            }
            const saved = runFromApi(body);
            if (!saved || saved.projectId !== projectId || (runId && saved.id !== runId)) {
                setNotice("The backend returned an invalid draft response.");
                setAmbiguous(true);
                return;
            }
            startNavigation(() =>
                router.replace(
                    `/projects/${encodeURIComponent(projectId)}/runs/${encodeURIComponent(saved.id)}/review`,
                ),
            );
        } catch {
            if (operation.current === controller) {
                setNotice("The draft request could not be completed.");
                setAmbiguous(true);
            }
        } finally {
            if (operation.current === controller) {
                operation.current = null;
                setSaving(false);
            }
        }
    }

    return (
        <form ref={formRef} noValidate onSubmit={handleSubmit} className="mt-5">
            {draftNotice && (
                <p role="status" className="mb-3 text-sm text-content-secondary">
                    {draftNotice}
                </p>
            )}
            <fieldset
                disabled={pending}
                className="grid min-w-0 items-stretch gap-6 lg:grid-cols-[minmax(0,616fr)_minmax(0,720fr)]"
            >
                <DataConfiguration
                    demo={!backend}
                    configuration={configuration}
                    datasets={datasetFixtures}
                    errors={errors}
                    onDatasetChange={(id) => {
                        selectDataset(id);
                        setServerErrors({});
                        setNotice("");
                    }}
                    onChange={onChange}
                />
                <ConceptGeneration
                    configuration={configuration}
                    errors={errors}
                    onChange={onChange}
                    limits={backend ? resourceLimits : undefined}
                />
            </fieldset>
            <RunWorkflowSteps currentStep={1} />
            {backend && datasetFixtures.length === 0 && (
                <p className="mt-3 text-sm text-content-secondary">
                    This project has no datasets available for a run. Adding datasets to existing
                    projects is not yet supported.
                </p>
            )}
            {backend && pending && (
                <p role="status" className="mt-3 text-sm text-content-secondary">
                    Saving the draft and computing its estimate. Leaving this page does not
                    necessarily cancel backend processing.
                </p>
            )}
            <p role="status" aria-live="polite" className="mt-3 text-sm text-content">
                {notice}
            </p>
            {modelError && (
                <a
                    href="/settings/models"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-block min-h-11 text-primary underline"
                >
                    Open Model Settings (new tab)
                </a>
            )}
            {ambiguous && (
                <p role="alert" className="mt-2 text-sm text-content-secondary">
                    {runId ? "The update may have completed." : "The draft may have been created."}{" "}
                    Check the project workspace before retrying. Ending a browser request does not
                    necessarily cancel backend processing.{" "}
                    <Link
                        prefetch={false}
                        href={`/projects/${encodeURIComponent(projectId)}`}
                        className="text-primary underline"
                    >
                        Check project workspace
                    </Link>
                </p>
            )}
            <div className="mt-5 flex items-center justify-between gap-4">
                <Link
                    href={backend ? `/projects/${encodeURIComponent(projectId)}` : "/"}
                    prefetch={false}
                    aria-disabled={pending}
                    onClick={(event) => {
                        if (pending) event.preventDefault();
                    }}
                    className="flex min-h-[46px] min-w-[115px] items-center justify-center rounded-[9px] border border-outline bg-surface px-5 text-[15px] font-medium hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                >
                    Cancel
                </Link>
                <button
                    type="submit"
                    disabled={pending || (backend && datasetFixtures.length === 0)}
                    className="min-h-[46px] min-w-[120px] rounded-[9px] bg-primary px-5 text-[15px] font-medium text-on-primary hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-50"
                >
                    {pending ? "Saving draft..." : "Next"}
                </button>
            </div>
        </form>
    );
}
