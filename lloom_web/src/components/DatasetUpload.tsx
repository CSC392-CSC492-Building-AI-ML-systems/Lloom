"use client";

import { FileText, Upload, X } from "lucide-react";
import { useEffect, useState } from "react";
import type { DragEvent, RefObject } from "react";
import type { SelectedDataset } from "@/lib/datasets/selection";

type DatasetUploadProps = {
    disabled?: boolean;
    creation?: boolean;
    files: SelectedDataset[];
    onFilesAdded: (files: File[]) => void;
    onFileRemoved: (id: string) => void;
    inputRef: RefObject<HTMLInputElement | null>;
    requiredError: boolean;
    idPrefix: string;
    embedded?: boolean;
    submissionError?: { detail: string } | null;
    uploading?: boolean;
};

type UploadLimits = { uploadFileBytes: number; requestBodyBytes: number; uploadFiles: number };

function fileType(file: File) {
    return file.name.split(".").pop()?.toUpperCase() ?? "";
}

function formatSize(bytes: number) {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024)
        return `${(bytes / 1024).toLocaleString(undefined, { maximumFractionDigits: 1 })} KB`;
    return `${(bytes / (1024 * 1024)).toLocaleString(undefined, { maximumFractionDigits: 1 })} MB`;
}

export default function DatasetUpload({
    files,
    onFilesAdded,
    onFileRemoved,
    inputRef,
    requiredError,
    idPrefix,
    embedded = false,
    submissionError = null,
    uploading = false,
    disabled = false,
    creation = false,
}: DatasetUploadProps) {
    const [dragging, setDragging] = useState(false);
    const [limits, setLimits] = useState<UploadLimits | null>(null);
    const [limitError, setLimitError] = useState("");
    useEffect(() => {
        let active = true;
        void fetch("/api/limits", { cache: "no-store" })
            .then((response) => (response.ok ? response.json() : null))
            .then((value: unknown) => {
                if (
                    active &&
                    typeof value === "object" &&
                    value !== null &&
                    "uploadFileBytes" in value &&
                    "requestBodyBytes" in value &&
                    "uploadFiles" in value &&
                    Number.isSafeInteger(value.uploadFileBytes) &&
                    Number.isSafeInteger(value.requestBodyBytes) &&
                    Number.isSafeInteger(value.uploadFiles)
                ) {
                    setLimits({
                        uploadFileBytes: Number(value.uploadFileBytes),
                        requestBodyBytes: Number(value.requestBodyBytes),
                        uploadFiles: Number(value.uploadFiles),
                    });
                }
            })
            .catch(() => undefined);
        return () => {
            active = false;
        };
    }, []);
    const hasErrors = files.some((file) => file.status === "Error");
    const validating = files.some((file) => file.status === "Validating");
    const Heading = embedded ? "h3" : "h2";
    const Subheading = embedded ? "h4" : "h3";

    function addFiles(incoming: File[]) {
        if (disabled) return;
        setLimitError("");
        if (limits) {
            const combined = [...files.map((entry) => entry.file), ...incoming];
            if (combined.length > limits.uploadFiles) {
                setLimitError(
                    `Select no more than ${limits.uploadFiles} files per upload request.`,
                );
                return;
            }
            const oversized = incoming.find((file) => file.size > limits.uploadFileBytes);
            if (oversized) {
                setLimitError(
                    `${oversized.name} exceeds the ${formatSize(limits.uploadFileBytes)} per-file limit. Choose a smaller file.`,
                );
                return;
            }
            if (combined.reduce((total, file) => total + file.size, 0) > limits.requestBodyBytes) {
                setLimitError(
                    `The selected files exceed the ${formatSize(limits.requestBodyBytes)} total request limit. Remove files or choose smaller files.`,
                );
                return;
            }
        }
        onFilesAdded(incoming);
    }

    function handleDrop(event: DragEvent<HTMLDivElement>) {
        event.preventDefault();
        setDragging(false);
        addFiles(Array.from(event.dataTransfer.files));
    }

    return (
        <section
            aria-labelledby={`${idPrefix}-heading`}
            className={
                embedded ? "min-w-0" : "min-w-0 rounded-[14px] border border-outline bg-surface p-5"
            }
        >
            <Heading
                id={`${idPrefix}-heading`}
                className={`border-l-[5px] border-primary pl-3 font-medium ${embedded ? "text-lg" : "text-[23px]"}`}
            >
                Import data
            </Heading>
            <p className="mt-2 text-[15px] text-content-secondary">
                Select CSV or JSON files. Valid means client checks passed; backend acceptance is
                not guaranteed.{" "}
                {creation
                    ? "The backend validates again when you create the project."
                    : uploading
                      ? "The backend validates each file again before adding it to this project."
                      : "This demonstration does not upload files."}
                {limits && (creation || uploading) && (
                    <>
                        {" "}
                        Upload up to {limits.uploadFiles} files,{" "}
                        {formatSize(limits.uploadFileBytes)} each; the total request limit is{" "}
                        {formatSize(limits.requestBodyBytes)}.
                    </>
                )}
            </p>
            <div className="mt-4 border-t border-outline pt-4">
                <div
                    onDragOver={(event) => {
                        event.preventDefault();
                        setDragging(true);
                    }}
                    onDragLeave={(event) => {
                        if (!event.currentTarget.contains(event.relatedTarget as Node | null))
                            setDragging(false);
                    }}
                    onDrop={handleDrop}
                    className={`relative flex min-h-[176px] flex-col items-center justify-center rounded-xl border-[1.5px] border-dashed border-primary bg-info-surface p-4 text-center focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-primary ${dragging ? "ring-2 ring-primary" : ""}`}
                >
                    <input
                        ref={inputRef}
                        id={`${idPrefix}-files`}
                        type="file"
                        disabled={disabled}
                        multiple
                        accept=".csv,.json"
                        aria-label="Select dataset files (required)"
                        aria-required="true"
                        aria-invalid={requiredError || hasErrors || !!submissionError || undefined}
                        aria-describedby={`${idPrefix}-formats${requiredError || hasErrors || validating ? ` ${idPrefix}-error` : ""}${submissionError ? ` ${idPrefix}-submission-error` : ""}`}
                        onChange={(event) => {
                            addFiles(Array.from(event.target.files ?? []));
                            event.target.value = "";
                        }}
                        className="absolute inset-0 z-10 h-full w-full cursor-pointer opacity-0"
                    />
                    <div className="mb-2 flex h-12 w-12 items-center justify-center rounded-xl bg-surface text-primary">
                        <Upload size={34} strokeWidth={1.5} aria-hidden="true" />
                    </div>
                    <p className="text-xl font-medium">Drag and drop files here</p>
                    <p className="mt-2 text-[15px] text-content-secondary">
                        or click to browse your device
                    </p>
                    <p
                        id={`${idPrefix}-formats`}
                        className="mt-3 text-[13px] text-content-secondary"
                    >
                        CSV · JSON
                    </p>
                </div>
                <div
                    aria-live="polite"
                    className={`mt-2 min-h-5 text-sm ${hasErrors || requiredError ? "text-danger" : "text-content-secondary"}`}
                >
                    <p
                        id={`${idPrefix}-error`}
                        className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]"
                    >
                        {limitError ||
                            (hasErrors
                                ? "Remove or replace files with errors to continue."
                                : validating
                                  ? "Checking selected files?"
                                  : requiredError
                                    ? "Select at least one dataset file."
                                    : "")}
                    </p>
                </div>
                {submissionError && (
                    <p
                        id={`${idPrefix}-submission-error`}
                        role="alert"
                        className="mt-2 text-sm whitespace-pre-wrap break-words text-danger [overflow-wrap:anywhere]"
                    >
                        {submissionError.detail}
                    </p>
                )}
                <div className="mt-2 flex items-center justify-between gap-3">
                    <Subheading className="text-lg font-medium">Selected files</Subheading>
                    <span aria-live="polite" className="text-[13px] text-content-secondary">
                        {files.length} {files.length === 1 ? "file" : "files"}
                    </span>
                </div>
                <div
                    role="region"
                    aria-label="Selected dataset files"
                    tabIndex={0}
                    className="mt-3 max-h-32 overflow-auto rounded-[9px] border border-outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                >
                    <table className="w-full text-left text-[13px]">
                        <caption className="sr-only">
                            Selected dataset files and client validation results; files have not
                            been uploaded.
                        </caption>
                        <thead className="sticky top-0 z-10 bg-surface-subtle text-[11px] text-content-secondary">
                            <tr>
                                {["File name", "Type", "Size", "Status", "Actions"].map(
                                    (heading) => (
                                        <th
                                            key={heading}
                                            scope="col"
                                            className="px-3 py-2.5 font-medium whitespace-nowrap uppercase"
                                        >
                                            {heading}
                                        </th>
                                    ),
                                )}
                            </tr>
                        </thead>
                        <tbody aria-live="polite">
                            {files.length === 0 ? (
                                <tr>
                                    <td colSpan={5} className="px-4 py-5 text-content-secondary">
                                        No files selected.
                                    </td>
                                </tr>
                            ) : (
                                files.map(({ id, file, status, message }) => (
                                    <tr key={id} className="border-t border-outline">
                                        <td className="px-3 py-2">
                                            <div className="flex items-center gap-2">
                                                <FileText
                                                    size={21}
                                                    className="shrink-0 text-content-secondary"
                                                    aria-hidden="true"
                                                />
                                                <span className="min-w-[100px] break-all text-sm font-medium">
                                                    {file.name}
                                                </span>
                                            </div>
                                        </td>
                                        <td className="px-3 py-2 text-content-secondary">
                                            {fileType(file)}
                                        </td>
                                        <td className="px-3 py-2 whitespace-nowrap text-content-secondary">
                                            {formatSize(file.size)}
                                        </td>
                                        <td
                                            className={`px-3 py-2 ${status === "Error" ? "text-danger" : "text-content-secondary"}`}
                                        >
                                            <span>{status}</span>
                                            {message && (
                                                <p className="mt-1 min-w-40 max-w-72 break-words">
                                                    {message}
                                                </p>
                                            )}
                                        </td>
                                        <td className="px-3 py-2">
                                            <button
                                                type="button"
                                                disabled={disabled}
                                                aria-label={`Remove ${file.name}`}
                                                onClick={() => onFileRemoved(id)}
                                                className="flex h-9 w-9 items-center justify-center rounded-lg hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                                            >
                                                <X size={18} aria-hidden="true" />
                                            </button>
                                        </td>
                                    </tr>
                                ))
                            )}
                        </tbody>
                    </table>
                </div>
            </div>
        </section>
    );
}
