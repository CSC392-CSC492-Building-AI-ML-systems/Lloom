import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import Header from "@/components/Header";
import SettingsPageContent from "@/components/SettingsPageContent";
import RunSettingsForm from "./RunSettingsForm";
import { loadOwnedRun, loadRunProject } from "../../RunPage";

export const metadata: Metadata = { title: "Run Settings | LLooM Web" };

export default async function RunSettingsPage({
    params,
}: {
    params: Promise<{ projectId: string; runId: string }>;
}) {
    const { projectId, runId } = await params;
    const resolved = await loadRunProject(projectId);
    if (resolved.source === "demo") notFound();
    const run = await loadOwnedRun(projectId, runId);
    return (
        <div className="flex min-h-dvh flex-col">
            <Header showSearch={false} />
            <SettingsPageContent>
                <nav aria-label="Breadcrumb" className="text-[15px]">
                    <Link
                        href={`/projects/${encodeURIComponent(projectId)}`}
                        className="text-primary hover:underline"
                    >
                        {resolved.project.name}
                    </Link>
                    <span aria-hidden="true" className="mx-3">
                        /
                    </span>
                    <span className="text-content-secondary">{run.name}</span>
                </nav>
                <header className="mt-6">
                    <h1 className="text-2xl font-medium md:text-[32px]">Run Settings</h1>
                    <p className="mt-1 text-base text-content-secondary">
                        Review this run, duplicate its configuration, or remove it from the project.
                    </p>
                </header>
                <RunSettingsForm project={resolved.project} run={run} />
            </SettingsPageContent>
        </div>
    );
}
