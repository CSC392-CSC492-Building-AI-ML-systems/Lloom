import type { Metadata } from "next";
import Header from "@/components/Header";
import Link from "next/link";
import RunPage, { loadRunProject } from "../../RunPage";
import ReviewRun from "./ReviewRun";

export const metadata: Metadata = { title: "Review Run | LLooM Web" };

export default async function ReviewRunPage({
    params,
}: {
    params: Promise<{ projectId: string }>;
}) {
    const { projectId } = await params;
    const resolved = await loadRunProject(projectId);
    if (resolved.source === "backend")
        return (
            <RunPage projectName={resolved.project.name} step={2}>
                <section className="mt-5 rounded-[14px] border border-outline bg-surface p-5">
                    <h2 className="text-xl font-medium">Choose a saved draft to review</h2>
                    <p className="mt-2 text-content-secondary">
                        Open a draft from the project workspace, or submit a new configuration
                        first.
                    </p>
                    <Link
                        prefetch={false}
                        className="mt-3 inline-block min-h-11 text-primary underline"
                        href={`/projects/${encodeURIComponent(projectId)}`}
                    >
                        Back to Project
                    </Link>
                </section>
            </RunPage>
        );
    const project = resolved.project;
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
                            2
                        </span>
                        Review Run
                    </h1>
                    <p className="text-base text-content-secondary">
                        Project: {project.name} <span className="text-sm">(fixture)</span>
                    </p>
                </div>
                <p className="mt-3 text-base text-content-secondary">
                    Review your dataset and concept generation settings before starting LLooM.
                </p>
                <p className="mt-1 text-[13px] text-content-secondary">
                    Fixture preview — project, dataset, provider, and model data is illustrative.
                    Refreshing resets your settings. Nothing is saved or uploaded.
                </p>
                <ReviewRun />
            </main>
        </div>
    );
}
