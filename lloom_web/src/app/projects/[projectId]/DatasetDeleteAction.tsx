"use client";

import { useState } from "react";
import {
    canDeleteDataset,
    datasetDeleteError,
    datasetReferenceMessage,
} from "./dataset-management-contract";

async function responseDetail(response: Response): Promise<string | undefined> {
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
        // Empty responses use a local fallback.
    }
}

export default function DatasetDeleteAction({
    projectId,
    datasetId,
    datasetName,
    referenceCount,
    disabled = false,
    onPendingChange,
    onDeleted,
    onConflict,
}: {
    projectId: string;
    datasetId: string;
    datasetName: string;
    referenceCount: number;
    disabled?: boolean;
    onPendingChange: (pending: boolean) => void;
    onDeleted: () => void;
    onConflict: () => void;
}) {
    const [confirming, setConfirming] = useState(false);
    const [pending, setPending] = useState(false);
    const [error, setError] = useState("");

    async function remove() {
        if (pending || disabled || !canDeleteDataset(referenceCount)) return;
        setPending(true);
        onPendingChange(true);
        setError("");
        try {
            const response = await fetch(
                `/api/projects/${encodeURIComponent(projectId)}/datasets/${encodeURIComponent(datasetId)}`,
                { method: "DELETE", cache: "no-store" },
            );
            if (!response.ok) {
                const detail = await responseDetail(response);
                setError(datasetDeleteError(response.status, detail));
                if (response.status === 409) onConflict();
                return;
            }
            onDeleted();
        } catch {
            setError(
                "Unable to confirm dataset deletion. Refresh the project before trying again.",
            );
        } finally {
            setPending(false);
            onPendingChange(false);
        }
    }

    if (!canDeleteDataset(referenceCount))
        return (
            <p className="mt-3 text-sm text-content-secondary">
                {datasetReferenceMessage(referenceCount)}
            </p>
        );

    return (
        <div className="mt-3">
            {!confirming ? (
                <button
                    type="button"
                    onClick={() => setConfirming(true)}
                    disabled={disabled || pending}
                    className="min-h-9 rounded px-2 text-sm text-danger underline hover:bg-danger-surface focus-visible:outline-2 focus-visible:outline-danger disabled:cursor-not-allowed disabled:opacity-50"
                >
                    Delete dataset
                </button>
            ) : (
                <div
                    role="alertdialog"
                    aria-labelledby={`delete-dataset-title-${datasetId}`}
                    aria-describedby={`delete-dataset-description-${datasetId}`}
                    className="rounded-lg border border-danger bg-danger-surface p-3"
                >
                    <p id={`delete-dataset-title-${datasetId}`} className="font-medium">
                        Delete {datasetName}?
                    </p>
                    <p id={`delete-dataset-description-${datasetId}`} className="mt-1 text-sm">
                        This permanently removes this dataset. Datasets referenced by existing runs
                        cannot be deleted.
                    </p>
                    <div className="mt-3 flex flex-wrap gap-2">
                        <button
                            type="button"
                            onClick={() => setConfirming(false)}
                            disabled={disabled || pending}
                            className="min-h-9 rounded border border-outline bg-surface px-3 text-sm focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-50"
                        >
                            Keep dataset
                        </button>
                        <button
                            type="button"
                            onClick={() => void remove()}
                            disabled={disabled || pending}
                            className="min-h-9 rounded bg-danger px-3 text-sm font-medium text-white focus-visible:outline-2 focus-visible:outline-danger disabled:opacity-50"
                        >
                            {pending ? "Deleting…" : "Permanently delete"}
                        </button>
                    </div>
                </div>
            )}
            {error && (
                <p role="alert" className="mt-2 text-sm text-danger">
                    {error}
                </p>
            )}
        </div>
    );
}
