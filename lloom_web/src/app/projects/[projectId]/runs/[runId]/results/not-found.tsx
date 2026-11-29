"use client";

import Link from "next/link";
import { useParams } from "next/navigation";

export default function ResultsNotFound() {
    const { projectId } = useParams<{ projectId: string }>();
    return (
        <section className="py-6">
            <h1 className="text-2xl font-medium">Run results not found</h1>
            <p className="mt-3 text-content-secondary">
                This run is not available for the selected project.
            </p>
            <Link
                prefetch={false}
                href={`/projects/${encodeURIComponent(projectId)}`}
                className="mt-5 inline-flex min-h-11 items-center rounded text-primary hover:underline focus-visible:outline-2 focus-visible:outline-primary"
            >
                Back to Project
            </Link>
        </section>
    );
}
