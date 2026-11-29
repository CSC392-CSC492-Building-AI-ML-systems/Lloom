import type { ReactNode } from "react";
import { Suspense } from "react";
import { getDemoProject } from "../../project-data";
import RunConfigurationProvider from "./RunConfigurationProvider";

export default async function NewRunLayout({
    children,
    params,
}: {
    children: ReactNode;
    params: Promise<{ projectId: string }>;
}) {
    const { projectId } = await params;
    const project = getDemoProject(projectId);
    if (!project) return children;
    return (
        <Suspense fallback={<p className="p-6">Loading run configuration...</p>}>
            <RunConfigurationProvider key={projectId} project={project}>
                {children}
            </RunConfigurationProvider>
        </Suspense>
    );
}
