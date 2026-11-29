import { notFound } from "next/navigation";
import type { Metadata } from "next";
import RunPage, { loadOwnedRun, loadRunProject, RunUnavailable } from "../../RunPage";
import RunReview from "../../new/review/RunReview";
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
                <RunReview
                    configuration={run.configuration}
                    estimatedCost={run.estimatedCost}
                    datasets={project.project.datasets}
                    projectId={projectId}
                    model={run.model}
                    configureHref={`/projects/${encodeURIComponent(projectId)}/runs/${encodeURIComponent(runId)}/edit`}
                />
            ) : (
                <RunUnavailable projectId={projectId} status={run.status} />
            )}
        </RunPage>
    );
}
