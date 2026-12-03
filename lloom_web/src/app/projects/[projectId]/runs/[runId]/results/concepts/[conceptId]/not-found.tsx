"use client";

import Link from "next/link";
import { useParams } from "next/navigation";

export default function ConceptNotFound() {
    const { projectId, runId } = useParams<{ projectId: string; runId: string }>();
    return (
        <section className="py-6">
            <h1 className="text-2xl font-medium">Concept not found</h1>
            <p className="mt-3 text-content-secondary">
                This concept or run does not belong to the selected project.
            </p>
            <Link
                prefetch={false}
                href={`/projects/${encodeURIComponent(projectId)}/runs/${encodeURIComponent(runId)}/results`}
                className="mt-5 inline-flex min-h-11 items-center rounded text-primary hover:underline focus-visible:outline-2 focus-visible:outline-primary"
            >
                Back to Concept Explorer
            </Link>
        </section>
    );
}
