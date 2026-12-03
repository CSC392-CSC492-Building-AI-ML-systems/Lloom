"use client";

import RecentProjectItem from "./RecentProjectItem";
import { useProjectSearch } from "./ProjectSearchProvider";
import type { ProjectSummary } from "@/lib/api/types";
import { filterProjects } from "@/lib/project-search";

type ProjectListItem = ProjectSummary & { lastOpenedLabel: string };

export default function RecentProjectList({ projects }: { projects: ProjectListItem[] }) {
    const search = useProjectSearch();
    const filtered = filterProjects(projects, search?.query ?? "");

    if (!projects.length)
        return <p className="px-5 py-6 text-content-secondary">No projects yet.</p>;
    if (!filtered.length)
        return (
            <div className="px-5 py-6 text-content-secondary">
                <p>No projects match “{search?.query.trim()}”.</p>
                <button
                    type="button"
                    onClick={() => search?.setQuery("")}
                    className="mt-2 min-h-11 text-primary underline focus-visible:outline-2 focus-visible:outline-primary"
                >
                    Clear search
                </button>
            </div>
        );
    return (
        <>
            {filtered.map((project) => (
                <RecentProjectItem
                    key={project.id}
                    id={project.id}
                    name={project.name}
                    description={project.description}
                    lastOpenedLabel={project.lastOpenedLabel}
                />
            ))}
        </>
    );
}
