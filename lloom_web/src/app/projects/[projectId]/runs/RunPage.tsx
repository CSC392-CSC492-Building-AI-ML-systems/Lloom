import type { ReactNode } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import Header from "@/components/Header";
import { ApiError } from "@/lib/api/errors";
import { getProjectRun } from "@/lib/api/runs";
import { resolveProject } from "../project-data";

export async function loadRunProject(projectId: string) {
    try {
        return await resolveProject(projectId);
    } catch (error) {
        if (error instanceof ApiError && error.status === 404) notFound();
        throw error;
    }
}
export async function loadOwnedRun(projectId: string, runId: string) {
    try {
        return await getProjectRun(projectId, runId);
    } catch (error) {
        if (error instanceof ApiError && error.status === 404) notFound();
        throw error;
    }
}
export function RunUnavailable({
    projectId,
    status,
    runId,
}: {
    projectId: string;
    status: string;
    runId?: string;
}) {
    return (
        <section className="mt-5 rounded-[14px] border border-outline bg-surface p-5">
            <h2 className="text-xl font-medium">This run is {status}</h2>
            <p className="mt-2 text-content-secondary">
                Only Draft runs can be reviewed or edited here. Open Progress to view execution
                status.
            </p>
            <Link
                prefetch={false}
                className="mt-3 inline-block min-h-11 text-primary underline"
                href={`/projects/${encodeURIComponent(projectId)}`}
            >
                Back to Project
            </Link>
            {runId && (
                <Link
                    prefetch={false}
                    className="ml-5 inline-block min-h-11 text-primary underline"
                    href={`/projects/${encodeURIComponent(projectId)}/runs/${encodeURIComponent(runId)}/progress`}
                >
                    Open Progress
                </Link>
            )}
        </section>
    );
}
export default function RunPage({
    projectName,
    step,
    demo = false,
    children,
}: {
    projectName: string;
    step: 1 | 2;
    demo?: boolean;
    children: ReactNode;
}) {
    return (
        <div className="flex min-h-dvh flex-col">
            <Header showSearch={false} />
            <main className="flex-1 px-4 py-6 md:px-10">
                <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-b border-content pb-1">
                    <h1 className="flex items-center gap-2.5 text-2xl font-medium">
                        <span
                            aria-hidden="true"
                            className="flex h-7 w-7 items-center justify-center rounded-full border-2 border-content text-lg"
                        >
                            {step}
                        </span>
                        {step === 1 ? "Configure Run" : "Review Run"}
                    </h1>
                    <p className="text-base text-content-secondary">
                        Project: {projectName} {demo && <span className="text-sm">(fixture)</span>}
                    </p>
                </div>
                <p className="mt-3 text-base text-content-secondary">
                    {step === 1
                        ? "Select a dataset and customize how LLooM discovers concepts."
                        : "Review your saved dataset and concept generation settings."}
                </p>
                {children}
            </main>
        </div>
    );
}
