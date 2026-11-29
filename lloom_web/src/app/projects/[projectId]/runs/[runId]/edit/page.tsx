import { notFound } from "next/navigation";
import type { Metadata } from "next";
import RunPage, { loadOwnedRun, loadRunProject, RunUnavailable } from "../../RunPage";
import BackendRunEditor from "../../new/BackendRunEditor";

export const metadata: Metadata = { title: "Configure Run | LLooM Web" };
export default async function EditRunPage({
    params,
}: {
    params: Promise<{ projectId: string; runId: string }>;
}) {
    const { projectId, runId } = await params;
    const project = await loadRunProject(projectId);
    if (project.source === "demo") notFound();
    const run = await loadOwnedRun(projectId, runId);
    return (
        <RunPage projectName={project.project.name} step={1}>
            {run.status === "Draft" ? (
                <BackendRunEditor project={project.project} run={run} />
            ) : (
                <RunUnavailable projectId={projectId} runId={runId} status={run.status} />
            )}
        </RunPage>
    );
}
