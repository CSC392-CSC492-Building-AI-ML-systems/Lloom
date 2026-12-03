import { notFound } from "next/navigation";
import type { Metadata } from "next";
import RunPage, { loadOwnedRun, loadRunProject, RunUnavailable } from "../../RunPage";
import BackendRunReview from "../../new/review/BackendRunReview";
import RefreshProjects from "@/components/RefreshProjects";

export const metadata: Metadata = { title: "Review Run | LLooM Web" };
export default async function ReviewDraftPage({
    params,
}: {
    params: Promise<{ projectId: string; runId: string }>;
}) {
    const { projectId, runId } = await params;
    const project = await loadRunProject(projectId);
    if (project.source === "demo") notFound();
    const run = await loadOwnedRun(projectId, runId);
    return (
        <RunPage projectName={project.project.name} step={2}>
            <RefreshProjects />
            {run.status === "Draft" ? (
                <BackendRunReview project={project.project} initial={run} />
            ) : (
                <RunUnavailable projectId={projectId} runId={runId} status={run.status} />
            )}
        </RunPage>
    );
}
