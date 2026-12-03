"use client";

import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { X } from "lucide-react";
import DatasetUpload from "./DatasetUpload";
import useDatasetSelection from "@/hooks/useDatasetSelection";
import { errorDetail } from "@/lib/api/errors";
import { canSubmitDatasetUpload } from "@/app/projects/[projectId]/dataset-management-contract";

export default function AddDatasetDialog({
    projectId,
    projectName,
    demo = false,
    onClose,
    onUploaded,
}: {
    projectId?: string;
    projectName: string;
    demo?: boolean;
    onClose: () => void;
    onUploaded?: () => void;
}) {
    const dialogRef = useRef<HTMLDialogElement>(null);
    const closeRef = useRef<HTMLButtonElement>(null);
    const inputRef = useRef<HTMLInputElement>(null);
    const inFlight = useRef(false);
    const {
        entries: files,
        addFiles,
        removeFile,
        ready,
        getFiles,
        associateBackendError,
    } = useDatasetSelection();
    const [submitted, setSubmitted] = useState(false);
    const [notice, setNotice] = useState("");
    const [uploadError, setUploadError] = useState("");
    const [uploading, setUploading] = useState(false);

    useEffect(() => {
        const dialog = dialogRef.current;
        if (!dialog) return;
        const origin = document.activeElement;
        const { scrollX, scrollY } = window;
        const overflow = document.body.style.overflow;
        document.body.style.overflow = "hidden";
        dialog.showModal();
        closeRef.current?.focus({ preventScroll: true });
        window.scrollTo(scrollX, scrollY);
        return () => {
            dialog.close();
            document.body.style.overflow = overflow;
            if (origin instanceof HTMLElement && origin.isConnected)
                origin.focus({ preventScroll: true });
            window.scrollTo(scrollX, scrollY);
        };
    }, []);

    async function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (inFlight.current || uploading) return;
        const selectedFiles = getFiles();
        setSubmitted(true);
        setNotice("");
        setUploadError("");
        if (!selectedFiles.length) {
            inputRef.current?.focus();
            return;
        }
        if (!canSubmitDatasetUpload(selectedFiles)) return;
        if (demo || !projectId) {
            setNotice(
                "Demo files are not uploaded or saved. Your selections remain while this preview is open.",
            );
            return;
        }

        inFlight.current = true;
        setUploading(true);
        const form = new FormData();
        selectedFiles.forEach(({ file }) => form.append("files", file));
        try {
            const response = await fetch(
                `/api/projects/${encodeURIComponent(projectId)}/datasets`,
                { method: "POST", body: form, cache: "no-store" },
            );
            const body: unknown = await response.json().catch(() => null);
            if (!response.ok) {
                const detail =
                    errorDetail(body) || `Dataset upload failed (HTTP ${response.status}).`;
                if (
                    (response.status === 422 || response.status === 415) &&
                    associateBackendError(detail)
                )
                    return;
                setUploadError(detail);
                return;
            }
            if (
                typeof body !== "object" ||
                body === null ||
                !("datasets" in body) ||
                !Array.isArray(body.datasets) ||
                body.datasets.length !== selectedFiles.length
            ) {
                setUploadError(
                    "The upload response could not be confirmed. Refresh the project before retrying; the files may have been added.",
                );
                return;
            }
            onUploaded?.();
            onClose();
        } catch {
            setUploadError(
                "Unable to confirm the upload. Your files are still selected; refresh the project before retrying to avoid adding them twice.",
            );
        } finally {
            inFlight.current = false;
            setUploading(false);
        }
    }

    return (
        <dialog
            ref={dialogRef}
            aria-labelledby="add-dataset-dialog-heading"
            aria-describedby="add-dataset-help"
            className="fixed inset-0 m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-[760px] overflow-y-auto overscroll-contain rounded-[14px] border border-outline bg-surface p-5 text-content shadow-xl backdrop:bg-content/30 md:p-6"
            onCancel={(event) => {
                event.preventDefault();
                if (!uploading) onClose();
            }}
            onClick={(event) => {
                if (uploading || event.target !== event.currentTarget) return;
                const bounds = event.currentTarget.getBoundingClientRect();
                if (
                    event.clientX < bounds.left ||
                    event.clientX > bounds.right ||
                    event.clientY < bounds.top ||
                    event.clientY > bounds.bottom
                )
                    onClose();
            }}
        >
            <div className="flex items-center justify-between gap-3">
                <h2 id="add-dataset-dialog-heading" className="text-xl font-medium">
                    Add Dataset
                </h2>
                <button
                    ref={closeRef}
                    type="button"
                    aria-label="Close Add Dataset"
                    onClick={onClose}
                    disabled={uploading}
                    className="flex min-h-11 min-w-11 items-center justify-center rounded-md bg-surface-subtle text-content-secondary hover:bg-info-surface focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-50"
                >
                    <X size={16} aria-hidden="true" />
                </button>
            </div>
            <p id="add-dataset-help" className="mt-3 text-sm break-words text-content-secondary">
                {demo
                    ? `${projectName}: demonstration only. Files are not uploaded or saved.`
                    : `Add one or more CSV or JSON files to ${projectName}. Existing datasets and runs will be kept.`}
            </p>
            <form noValidate aria-busy={uploading} className="mt-5" onSubmit={submit}>
                <fieldset disabled={uploading}>
                    <DatasetUpload
                        idPrefix="add-dataset"
                        embedded
                        uploading={!demo}
                        files={files}
                        inputRef={inputRef}
                        requiredError={submitted && files.length === 0}
                        submissionError={uploadError ? { detail: uploadError } : null}
                        onFilesAdded={(incoming) => {
                            addFiles(incoming);
                            setNotice("");
                            setUploadError("");
                        }}
                        onFileRemoved={(id) => {
                            removeFile(id);
                            setNotice("");
                            setUploadError("");
                        }}
                    />
                </fieldset>
                <p
                    role="status"
                    aria-live="polite"
                    className="mt-4 text-sm text-content-secondary empty:hidden"
                >
                    {notice}
                </p>
                {uploadError && !files.some((file) => file.status === "Error") && (
                    <p role="alert" className="mt-3 text-sm whitespace-pre-wrap text-danger">
                        {uploadError}
                    </p>
                )}
                <div className="mt-5 flex flex-wrap justify-end gap-3">
                    <button
                        type="button"
                        onClick={onClose}
                        disabled={uploading}
                        className="min-h-11 rounded-lg border border-outline bg-surface px-4 text-primary hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-50"
                    >
                        Cancel
                    </button>
                    <button
                        type="submit"
                        disabled={uploading || !ready || !canSubmitDatasetUpload(files)}
                        className="min-h-11 rounded-lg bg-primary px-4 text-on-primary hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                    >
                        {uploading ? "Uploading…" : "Add Dataset"}
                    </button>
                </div>
            </form>
        </dialog>
    );
}
