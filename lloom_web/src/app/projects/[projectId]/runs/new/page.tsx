import type { Metadata } from "next";
import ConfigureRunForm from "./ConfigureRunForm";
import BackendRunEditor from "./BackendRunEditor";
import RunPage, { loadRunProject } from "../RunPage";

export const metadata: Metadata = { title: "Configure Run | LLooM Web" };
export default async function ConfigureRunPage({
    params,
}: {
    params: Promise<{ projectId: string }>;
}) {
    const { projectId } = await params;
    const resolved = await loadRunProject(projectId);
    return (
        <RunPage projectName={resolved.project.name} step={1} demo={resolved.source === "demo"}>
            {resolved.source === "demo" ? (
                <ConfigureRunForm />
            ) : (
                <BackendRunEditor project={resolved.project} />
            )}
        </RunPage>
    );
}
