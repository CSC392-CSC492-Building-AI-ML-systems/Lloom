import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import Header from "@/components/Header";
import SettingsPageContent from "@/components/SettingsPageContent";
import { ApiError } from "@/lib/api/errors";
import { resolveProject } from "../project-data";
import ProjectSettingsForm from "./ProjectSettingsForm";

type Props = { params: Promise<{ projectId: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
    try {
        const resolved = await resolveProject((await params).projectId);
        if (resolved.source === "demo") return { title: "Project Settings | LLooM Web" };
        return { title: `Settings: ${resolved.project.name} | LLooM Web` };
    } catch {
        return { title: "Project Settings | LLooM Web" };
    }
}

export default async function ProjectSettingsPage({ params }: Props) {
    const { projectId } = await params;
    const resolved = await resolveProject(projectId).catch((error: unknown) => {
        if (error instanceof ApiError && error.status === 404) notFound();
        throw error;
    });

    // Fixture projects are demonstrations, never mutable saved resources.
    if (resolved.source === "demo") notFound();

    const project = resolved.project;
    return (
        <div className="flex min-h-dvh flex-col">
            <Header showSearch={false} />
            <SettingsPageContent>
                <nav aria-label="Breadcrumb" className="text-[15px]">
                    <ol className="flex flex-wrap gap-x-3 gap-y-1">
                        <li>
                            <Link
                                href={`/projects/${encodeURIComponent(project.id)}`}
                                className="rounded text-primary hover:underline focus-visible:outline-2 focus-visible:outline-primary"
                            >
                                {project.name}
                            </Link>
                        </li>
                        <li aria-current="page" className="text-content-secondary">
                            <span aria-hidden="true" className="mr-3">
                                /
                            </span>
                            Project Settings
                        </li>
                    </ol>
                </nav>
                <header className="mt-6">
                    <h1 className="text-2xl font-medium md:text-[32px]">Project Settings</h1>
                    <p className="mt-1 text-base text-content-secondary">
                        Edit project details and review its saved data.
                    </p>
                </header>
                <ProjectSettingsForm project={project} />
            </SettingsPageContent>
        </div>
    );
}
