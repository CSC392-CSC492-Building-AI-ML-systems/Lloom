"use client";

import { useEffect, useRef } from "react";
import type { RefObject } from "react";
import Link from "next/link";
import { X } from "lucide-react";

export default function HelpDialog({
    onClose,
    returnFocusRef,
}: {
    onClose: () => void;
    returnFocusRef: RefObject<HTMLButtonElement | null>;
}) {
    const dialog = useRef<HTMLDialogElement>(null);
    const closeButton = useRef<HTMLButtonElement>(null);
    useEffect(() => {
        const element = dialog.current;
        if (!element) return;
        const trigger = returnFocusRef.current;
        element.showModal();
        closeButton.current?.focus();
        return () => {
            if (element.open) element.close();
            trigger?.focus({ preventScroll: true });
        };
    }, [returnFocusRef]);

    return (
        <dialog
            ref={dialog}
            aria-labelledby="help-about-heading"
            onCancel={(event) => {
                event.preventDefault();
                onClose();
            }}
            className="fixed inset-0 m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-2xl overflow-y-auto rounded-[14px] border border-outline bg-surface p-5 text-content shadow-xl backdrop:bg-content/30 md:p-7"
        >
            <div className="flex items-start justify-between gap-4">
                <div>
                    <h2 id="help-about-heading" className="text-2xl font-medium">
                        Help &amp; About LLooM
                    </h2>
                    <p className="mt-2 text-sm text-content-secondary">
                        LLooM helps analyze unstructured text by surfacing interpretable concepts
                        for exploration.
                    </p>
                </div>
                <button
                    ref={closeButton}
                    type="button"
                    aria-label="Close Help and About"
                    onClick={onClose}
                    className="flex min-h-11 min-w-11 items-center justify-center rounded-md bg-surface-subtle text-content-secondary hover:bg-info-surface focus-visible:outline-2 focus-visible:outline-primary"
                >
                    <X size={20} aria-hidden="true" />
                </button>
            </div>
            <ol className="mt-5 list-decimal space-y-3 pl-5 text-[15px] leading-6">
                <li>
                    Create a project and upload one or more CSV or JSON datasets with text columns.
                </li>
                <li>
                    Configure your supported model and credentials in{" "}
                    <Link
                        href="/settings/models"
                        onClick={onClose}
                        className="text-primary underline"
                    >
                        API &amp; Model Settings
                    </Link>
                    .
                </li>
                <li>
                    From a project, create a run, review its configuration, then start the analysis.
                </li>
                <li>
                    Explore generated concepts, matching documents, scores, evidence, and dataset
                    groupings in the results.
                </li>
                <li>Download analysis result summaries as CSV or JSON from the results page.</li>
            </ol>
            <div className="mt-6 border-t border-outline pt-4 text-sm leading-6 text-content-secondary">
                <h3 className="font-medium text-content">About</h3>
                <p className="mt-1">
                    LLooM is a research project that applies concept induction to unstructured text.
                    The original research was produced by the Stanford Human-Computer Interaction
                    Group and collaborators.
                </p>
                <div className="mt-2 flex flex-wrap gap-x-4 gap-y-2">
                    <a
                        href="https://stanfordhci.github.io/lloom/about/get-started.html"
                        target="_blank"
                        rel="noreferrer"
                        className="text-primary underline"
                    >
                        LLooM project guide
                    </a>
                    <a
                        href="https://doi.org/10.1145/3613904.3642830"
                        target="_blank"
                        rel="noreferrer"
                        className="text-primary underline"
                    >
                        Original CHI 2024 research paper
                    </a>
                </div>
            </div>
        </dialog>
    );
}
