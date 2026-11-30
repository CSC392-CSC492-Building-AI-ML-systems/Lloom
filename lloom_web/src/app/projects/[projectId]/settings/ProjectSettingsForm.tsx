"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { FormEvent } from "react";
import type { ProjectDetail } from "@/lib/api/types";
import {
    canConfirmProjectDeletion,
    projectDeletionFeedback,
    projectNameError,
} from "./project-settings-contract";

const cardClass = "rounded-[14px] border border-outline bg-surface p-5 md:p-6";
const controlClass =
    "mt-2.5 min-h-[51px] w-full rounded-[9px] border border-outline bg-surface px-3.5 text-[15px] text-content focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-60";
const focusClass =
    "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary";

function displayDate(value: string) {
    return new Intl.DateTimeFormat("en-CA", {
        year: "numeric",
        month: "long",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
    }).format(new Date(value));
}

async function detailFrom(response: Response): Promise<string | undefined> {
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
        // Empty or non-JSON responses use a local fallback.
    }
}

export default function ProjectSettingsForm({ project }: { project: ProjectDetail }) {
    const router = useRouter();
    const [name, setName] = useState(project.name);
    const [description, setDescription] = useState(project.description);
    const [persistedName, setPersistedName] = useState(project.name);
    const [pending, setPending] = useState<"save" | "delete" | null>(null);
    const [nameError, setNameError] = useState("");
    const [saveMessage, setSaveMessage] = useState("");
    const [saveError, setSaveError] = useState("");
    const [showDeleteConfirmation, setShowDeleteConfirmation] = useState(false);
    const [confirmationName, setConfirmationName] = useState("");
    const [deleteError, setDeleteError] = useState("");

    async function save(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (pending !== null) return;
        const validationError = projectNameError(name);
        if (validationError) {
            setNameError(validationError);
            setSaveError("");
            setSaveMessage("");
            return;
        }
        const normalizedName = name.trim();

        setNameError("");
        setSaveError("");
        setSaveMessage("");
        setDeleteError("");
        setPending("save");
        try {
            const response = await fetch(`/api/projects/${encodeURIComponent(project.id)}`, {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ name: normalizedName, description: description.trim() }),
                cache: "no-store",
            });
            if (!response.ok) {
                const detail = await detailFrom(response);
                throw new Error(detail || "Unable to save project details. Please try again.");
            }
            const body: unknown = await response.json();
            if (
                typeof body !== "object" ||
                body === null ||
                !("name" in body) ||
                typeof body.name !== "string" ||
                !("description" in body) ||
                typeof body.description !== "string"
            ) {
                throw new Error(
                    "The saved project details could not be confirmed. Reload and check the project.",
                );
            }
            setName(body.name);
            setDescription(body.description);
            setPersistedName(body.name);
            setSaveMessage("Project details saved.");
            router.refresh();
        } catch (error) {
            setSaveError(
                error instanceof Error
                    ? error.message
                    : "Unable to save project details. Please try again.",
            );
        } finally {
            setPending(null);
        }
    }

    async function removeProject() {
        if (pending !== null || !canConfirmProjectDeletion(confirmationName, persistedName)) return;
        setPending("delete");
        setDeleteError("");
        setSaveError("");
        try {
            const response = await fetch(`/api/projects/${encodeURIComponent(project.id)}`, {
                method: "DELETE",
                cache: "no-store",
            });
            if (!response.ok) {
                const detail = await detailFrom(response);
                const feedback = projectDeletionFeedback(response.status, detail);
                throw new Error(feedback.message);
            }
            router.replace("/");
            router.refresh();
        } catch (error) {
            setDeleteError(
                error instanceof Error
                    ? error.message
                    : "Unable to delete the project. Please try again.",
            );
        } finally {
            setPending(null);
        }
    }

    return (
        <div className="mt-6 max-w-[920px] space-y-6">
            <section aria-labelledby="project-details-heading" className={cardClass}>
                <h2
                    id="project-details-heading"
                    className="border-l-[5px] border-primary pl-3 text-[23px] font-medium"
                >
                    Project details
                </h2>
                <form onSubmit={save} aria-busy={pending === "save"} className="mt-5">
                    <fieldset disabled={pending !== null} className="space-y-5">
                        <div>
                            <label
                                htmlFor="settings-project-name"
                                className="block text-[15px] font-medium"
                            >
                                Project name <span aria-hidden="true">*</span>
                            </label>
                            <input
                                id="settings-project-name"
                                required
                                value={name}
                                onChange={(event) => {
                                    setName(event.target.value);
                                    setNameError("");
                                    setSaveError("");
                                    setSaveMessage("");
                                }}
                                aria-invalid={nameError ? true : undefined}
                                aria-describedby={
                                    nameError ? "settings-project-name-error" : undefined
                                }
                                className={controlClass}
                            />
                            {nameError && (
                                <p
                                    id="settings-project-name-error"
                                    role="alert"
                                    className="mt-1 text-sm text-danger"
                                >
                                    {nameError}
                                </p>
                            )}
                        </div>
                        <div>
                            <label
                                htmlFor="settings-project-description"
                                className="block text-[15px] font-medium"
                            >
                                Description
                            </label>
                            <textarea
                                id="settings-project-description"
                                value={description}
                                onChange={(event) => {
                                    setDescription(event.target.value);
                                    setSaveError("");
                                    setSaveMessage("");
                                }}
                                rows={4}
                                className={`${controlClass} min-h-28 resize-y py-3`}
                            />
                        </div>
                        {saveError && (
                            <p role="alert" className="text-sm text-danger">
                                {saveError}
                            </p>
                        )}
                        {saveMessage && (
                            <p role="status" className="text-sm text-success">
                                {saveMessage}
                            </p>
                        )}
                        <button
                            type="submit"
                            disabled={pending !== null}
                            className={`inline-flex min-h-11 min-w-[140px] items-center justify-center rounded-[9px] bg-primary px-5 text-[15px] font-medium text-on-primary hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50 ${focusClass}`}
                        >
                            {pending === "save" ? "Saving…" : "Save changes"}
                        </button>
                    </fieldset>
                </form>
            </section>

            <section aria-labelledby="project-information-heading" className={cardClass}>
                <h2
                    id="project-information-heading"
                    className="border-l-[5px] border-primary pl-3 text-[23px] font-medium"
                >
                    Project information
                </h2>
                <dl className="mt-5 grid gap-x-8 gap-y-4 sm:grid-cols-2">
                    <div>
                        <dt className="text-sm text-content-secondary">Created</dt>
                        <dd className="mt-1 text-[15px]">{displayDate(project.created)}</dd>
                    </div>
                    <div>
                        <dt className="text-sm text-content-secondary">Last opened</dt>
                        <dd className="mt-1 text-[15px]">{displayDate(project.lastOpened)}</dd>
                    </div>
                    <div>
                        <dt className="text-sm text-content-secondary">Datasets</dt>
                        <dd className="mt-1 text-[15px]">{project.datasets.length}</dd>
                    </div>
                    <div>
                        <dt className="text-sm text-content-secondary">Analysis runs</dt>
                        <dd className="mt-1 text-[15px]">{project.runs.length}</dd>
                    </div>
                </dl>
            </section>

            <section
                aria-labelledby="delete-project-heading"
                className="rounded-[14px] border border-danger bg-surface p-5 md:p-6"
            >
                <h2 id="delete-project-heading" className="text-[23px] font-medium text-danger">
                    Delete project
                </h2>
                <p className="mt-2 max-w-[720px] text-[15px] text-content-secondary">
                    This permanently removes the project and all associated datasets, runs, jobs,
                    and saved results from the live application database. Existing database backups
                    are not changed.
                </p>
                {!showDeleteConfirmation ? (
                    <button
                        type="button"
                        disabled={pending !== null}
                        onClick={() => {
                            setShowDeleteConfirmation(true);
                            setConfirmationName("");
                            setDeleteError("");
                        }}
                        className={`mt-5 inline-flex min-h-11 items-center justify-center rounded-[9px] border border-danger bg-surface px-5 text-[15px] font-medium text-danger hover:bg-surface-subtle disabled:cursor-not-allowed disabled:opacity-50 ${focusClass}`}
                    >
                        Delete project…
                    </button>
                ) : (
                    <div
                        role="group"
                        aria-labelledby="delete-confirmation-heading"
                        className="mt-5 max-w-[600px]"
                    >
                        <h3 id="delete-confirmation-heading" className="text-base font-medium">
                            Confirm project deletion
                        </h3>
                        <label
                            htmlFor="confirm-project-name"
                            className="mt-3 block text-sm text-content-secondary"
                        >
                            Type <span className="font-medium text-content">{persistedName}</span>{" "}
                            to confirm.
                        </label>
                        <input
                            id="confirm-project-name"
                            value={confirmationName}
                            onChange={(event) => setConfirmationName(event.target.value)}
                            disabled={pending !== null}
                            autoComplete="off"
                            className={controlClass}
                        />
                        {deleteError && (
                            <div role="alert" className="mt-3 text-sm text-danger">
                                <p>{deleteError}</p>
                                {deleteError.toLowerCase().includes("active run") && (
                                    <Link
                                        href={`/projects/${encodeURIComponent(project.id)}`}
                                        className={`mt-2 inline-block rounded underline ${focusClass}`}
                                    >
                                        Return to this project to review or cancel its active run.
                                    </Link>
                                )}
                            </div>
                        )}
                        <div className="mt-4 flex flex-wrap gap-3">
                            <button
                                type="button"
                                onClick={() => {
                                    setShowDeleteConfirmation(false);
                                    setConfirmationName("");
                                    setDeleteError("");
                                }}
                                disabled={pending !== null}
                                className={`inline-flex min-h-11 items-center justify-center rounded-[9px] border border-outline bg-surface px-5 text-[15px] hover:bg-surface-subtle disabled:cursor-not-allowed disabled:opacity-50 ${focusClass}`}
                            >
                                Keep project
                            </button>
                            <button
                                type="button"
                                onClick={() => void removeProject()}
                                disabled={
                                    pending !== null ||
                                    !canConfirmProjectDeletion(confirmationName, persistedName)
                                }
                                className={`inline-flex min-h-11 items-center justify-center rounded-[9px] border border-danger bg-danger px-5 text-[15px] font-medium text-white hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50 ${focusClass}`}
                            >
                                {pending === "delete" ? "Deleting…" : "Permanently delete project"}
                            </button>
                        </div>
                    </div>
                )}
            </section>
        </div>
    );
}
