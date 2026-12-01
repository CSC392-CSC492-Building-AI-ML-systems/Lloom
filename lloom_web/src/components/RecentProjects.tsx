import RecentProjectList from "./RecentProjectList";
import { Suspense } from "react";
import { ApiError } from "@/lib/api/client";
import { getProjects } from "@/lib/api/projects";

const dateFormatter = new Intl.DateTimeFormat("en-CA", {
    year: "numeric",
    month: "long",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
});

async function ProjectList() {
    let projects;
    try {
        projects = await getProjects();
    } catch (error) {
        return (
            <div className="px-5 py-6 text-content-secondary">
                <p role="alert">
                    {error instanceof ApiError ? error.message : "Unable to load projects."}
                </p>
                <form action="/" method="get">
                    <button
                        type="submit"
                        className="mt-3 inline-block cursor-pointer text-primary underline"
                    >
                        Try again
                    </button>
                </form>
            </div>
        );
    }
    return (
        <RecentProjectList
            projects={projects.map((project) => ({
                ...project,
                lastOpenedLabel: dateFormatter.format(new Date(project.lastOpened)),
            }))}
        />
    );
}

export default function RecentProjects() {
    return (
        <section
            aria-labelledby="projects-heading"
            className="mt-8 flex flex-1 flex-col md:min-h-0"
        >
            <h1
                id="projects-heading"
                className="mb-4 shrink-0 border-b border-content pb-1 text-2xl font-medium text-content"
            >
                Projects
            </h1>

            <div className="flex-1 rounded-xl border border-outline bg-surface md:min-h-0 md:overflow-y-auto">
                <Suspense
                    fallback={
                        <p role="status" className="px-5 py-6 text-content-secondary">
                            Loading projects…
                        </p>
                    }
                >
                    <ProjectList />
                </Suspense>
            </div>
        </section>
    );
}
