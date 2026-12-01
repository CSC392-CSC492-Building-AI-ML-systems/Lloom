import type { ProjectSummary } from "./api/types";

export function filterProjects<T extends ProjectSummary>(projects: T[], query: string): T[] {
    const normalized = query.trim().toLocaleLowerCase("en-US");
    if (!normalized) return projects;
    return projects.filter((project) =>
        `${project.name}\n${project.description}`.toLocaleLowerCase("en-US").includes(normalized),
    );
}
