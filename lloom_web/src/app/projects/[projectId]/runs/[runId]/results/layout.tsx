import { Suspense } from "react";
import type { ReactNode } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import Header from "@/components/Header";
import { resolveProject } from "../../../project-data";
import { ApiError } from "@/lib/api/errors";
import { getProjectResults, resultFailure } from "@/lib/api/results";
import { BackendResultsProvider, FixtureResultsProvider } from "./ResultsProvider";
import { isKnownResultRun } from "./results-navigation";
import ReloadResults from "./ReloadResults";

async function ResultsData({
    projectId,
    runId,
    children,
}: {
    projectId: string;
    runId: string;
    children: ReactNode;
}) {
    // Catch at this boundary too: project retrieval may otherwise throw raw details.
    let project;
    try {
        project = await resolveProject(projectId);
    } catch (error) {
        if (error instanceof ApiError && error.status === 404) notFound();
        return (
            <ReloadResults message="Unable to retrieve this project. Check the backend and reload." />
        );
    }
    if (project.source === "demo") {
        if (!isKnownResultRun(project.project, runId)) notFound();
        return (
            <FixtureResultsProvider project={project.project} runId={runId}>
                {children}
            </FixtureResultsProvider>
        );
    }
    let data;
    try {
        data = await getProjectResults(projectId, runId);
    } catch (error) {
        const failure = resultFailure(error);
        if (failure.status === 404) notFound();
        return (
            <section className="space-y-4 rounded-[14px] border border-outline bg-surface p-5">
                <h1 className="text-2xl font-medium">
                    {failure.status === 409
                        ? "Results are not available"
                        : "Unable to load results"}
                </h1>
                <ReloadResults message={failure.detail} />
                <Link
                    prefetch={false}
                    className="inline-block min-h-11 text-primary underline"
                    href={`/projects/${encodeURIComponent(projectId)}/runs/${encodeURIComponent(runId)}/progress`}
                >
                    Execution Summary
                </Link>
            </section>
        );
    }
    const brief = {
        id: project.project.id,
        name: project.project.name,
        datasets: project.project.datasets.map((d) => ({ id: d.id, name: d.name })),
    };
    return (
        <BackendResultsProvider project={brief} run={data.run} results={data.results}>
            {children}
        </BackendResultsProvider>
    );
}
export default async function ResultsLayout({
    params,
    children,
}: {
    params: Promise<{ projectId: string; runId: string }>;
    children: ReactNode;
}) {
    const { projectId, runId } = await params;
    return (
        <div className="flex min-h-dvh flex-col">
            <Header showSearch={false} />
            <main className="min-w-0 flex-1 px-4 py-6 md:px-10">
                <Suspense fallback={<p role="status">Loading results…</p>}>
                    <ResultsData projectId={projectId} runId={runId}>
                        {children}
                    </ResultsData>
                </Suspense>
            </main>
        </div>
    );
}
