"use client";
import { useEffect, useRef, useState } from "react";
export default function ResultExports({ projectId, runId }: { projectId: string; runId: string }) {
    const guard = useRef(false);
    const active = useRef<AbortController | null>(null);
    const [pending, setPending] = useState<string | null>(null);
    const [notice, setNotice] = useState("");
    useEffect(
        () => () => {
            active.current?.abort();
        },
        [],
    );
    async function download(format: "csv" | "json") {
        if (guard.current) return;
        guard.current = true;
        setPending(format);
        setNotice("");
        const controller = new AbortController();
        active.current = controller;
        try {
            const response = await fetch(
                `/api/projects/${encodeURIComponent(projectId)}/runs/${encodeURIComponent(runId)}/export?format=${format}`,
                {
                    cache: "no-store",
                    signal: AbortSignal.any([controller.signal, AbortSignal.timeout(75000)]),
                },
            );
            const disposition = response.headers.get("content-disposition");
            if (
                !response.ok ||
                disposition !== `attachment; filename="run-${runId}.${format}"` ||
                !response.headers
                    .get("content-type")
                    ?.startsWith(format === "csv" ? "text/csv" : "application/json")
            )
                throw new Error("Export failed");
            const blob = await response.blob();
            if (controller.signal.aborted) return;
            const url = URL.createObjectURL(blob);
            const anchor = document.createElement("a");
            anchor.href = url;
            anchor.download = `run-${runId}.${format}`;
            anchor.click();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
            setNotice(`${format.toUpperCase()} download prepared.`);
        } catch {
            if (!controller.signal.aborted)
                setNotice(
                    "Export failed. Check the backend and try again. No error response was downloaded.",
                );
        } finally {
            guard.current = false;
            if (!controller.signal.aborted) setPending(null);
        }
    }
    return (
        <section
            aria-label="Export concept summaries"
            className="rounded-[14px] border border-outline bg-surface p-5"
        >
            <div className="flex flex-wrap items-center gap-4">
                <h2 className="text-base font-medium">Export whole-run concept summaries</h2>
                {(["csv", "json"] as const).map((format) => (
                    <button
                        type="button"
                        key={format}
                        disabled={!!pending}
                        onClick={() => void download(format)}
                        className="min-h-11 rounded-[8px] border border-outline px-4 text-primary disabled:opacity-50"
                    >
                        {pending === format ? "Preparing…" : `Export ${format.toUpperCase()}`}
                    </button>
                ))}
            </div>
            <p className="mt-2 text-sm text-content-secondary">
                Grouping, slice, search, and table filters do not affect exports. CSV and JSON
                contain different backend-generated concept summaries.
            </p>
            <p role="status" className="mt-2 text-sm text-content-secondary">
                {notice}
            </p>
        </section>
    );
}
