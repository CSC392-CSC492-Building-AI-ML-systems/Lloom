import Link from "next/link";
export type WorkspaceRun = {
    id: string;
    name: string;
    datasetId: string;
    created: string;
    status: "Draft" | "Pending" | "Running" | "Completed" | "Failed" | "Cancelled";
    concepts?: number;
    temporary?: boolean;
};
type RunsProject = {
    id: string;
    name: string;
    datasets: { id: string; name: string }[];
    runs: WorkspaceRun[];
};

const actionClass =
    "inline-flex min-h-11 items-center rounded text-primary hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary";
const dateFormatter = new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
});

export default function ProjectRunsTable({
    project,
    demo = false,
}: {
    project: RunsProject;
    demo?: boolean;
}) {
    if (!project.runs.length)
        return (
            <p className="mt-4 text-[15px] text-content-secondary">
                {demo
                    ? "No runs yet. Choose New Run to configure your first analysis."
                    : "No runs yet. Choose New Run to create a draft."}
            </p>
        );
    return (
        <div
            role="region"
            aria-label="LLooM runs table"
            tabIndex={0}
            className="mt-4 overflow-x-auto rounded-md focus-visible:outline-2 focus-visible:outline-primary"
        >
            <table className="w-full min-w-[760px] text-left text-[13px]">
                <caption className="sr-only">
                    {demo ? "Fixture analysis runs" : "Analysis runs"} for {project.name}
                </caption>
                <thead className="bg-surface-subtle text-[11px] text-content-secondary">
                    <tr>
                        {["Run", "Dataset", "Status", "Concepts", "Created", "Action"].map(
                            (heading) => (
                                <th key={heading} scope="col" className="px-3 py-3 font-bold">
                                    {heading}
                                </th>
                            ),
                        )}
                    </tr>
                </thead>
                <tbody>
                    {(demo
                        ? [...project.runs].sort((a, b) => b.created.localeCompare(a.created))
                        : project.runs
                    ).map((run) => (
                        <tr key={run.id} className="border-t border-outline">
                            <th scope="row" className="px-3 py-4 text-sm font-medium">
                                {run.name}
                            </th>
                            <td className="px-3 py-4 text-content-secondary">
                                {project.datasets.find((dataset) => dataset.id === run.datasetId)
                                    ?.name ?? "Unavailable dataset"}
                            </td>
                            <td className="px-3 py-4">
                                <span
                                    className={`inline-block min-w-[100px] rounded-full px-3 py-1 text-center font-medium ${run.status === "Completed" ? "bg-success-surface text-success" : run.status === "Running" || run.status === "Pending" ? "bg-info-surface text-primary" : run.status === "Failed" || run.status === "Cancelled" ? "bg-surface-subtle text-danger" : "bg-page text-content-secondary"}`}
                                >
                                    {run.status}
                                </span>
                            </td>
                            <td className="px-3 py-4 text-content-secondary">
                                {run.status === "Completed" ? run.concepts : "—"}
                            </td>
                            <td className="px-3 py-4 whitespace-nowrap text-content-secondary">
                                <time dateTime={run.created}>
                                    {dateFormatter.format(
                                        new Date(
                                            run.created.length === 10
                                                ? `${run.created}T00:00:00Z`
                                                : run.created,
                                        ),
                                    )}
                                </time>
                            </td>
                            <td className="px-3 py-4 whitespace-nowrap">
                                {!demo && run.status === "Draft" ? (
                                    <span className="inline-flex flex-wrap gap-3">
                                        <Link
                                            prefetch={false}
                                            className={actionClass}
                                            aria-label={`Review ${run.name}`}
                                            href={`/projects/${encodeURIComponent(project.id)}/runs/${encodeURIComponent(run.id)}/review`}
                                        >
                                            Review
                                        </Link>
                                        <Link
                                            prefetch={false}
                                            className={actionClass}
                                            aria-label={`Settings for ${run.name}`}
                                            href={`/projects/${encodeURIComponent(project.id)}/runs/${encodeURIComponent(run.id)}/settings`}
                                        >
                                            Settings
                                        </Link>
                                    </span>
                                ) : !demo && run.status === "Completed" ? (
                                    <span className="inline-flex flex-wrap gap-3">
                                        <Link
                                            prefetch={false}
                                            className={actionClass}
                                            href={`/projects/${encodeURIComponent(project.id)}/runs/${encodeURIComponent(run.id)}/results`}
                                        >
                                            View Results
                                        </Link>
                                        <Link
                                            prefetch={false}
                                            className={actionClass}
                                            href={`/projects/${encodeURIComponent(project.id)}/runs/${encodeURIComponent(run.id)}/progress`}
                                        >
                                            Execution Summary
                                        </Link>
                                        <Link
                                            prefetch={false}
                                            className={actionClass}
                                            aria-label={`Settings for ${run.name}`}
                                            href={`/projects/${encodeURIComponent(project.id)}/runs/${encodeURIComponent(run.id)}/settings`}
                                        >
                                            Settings
                                        </Link>
                                    </span>
                                ) : !demo ? (
                                    <span className="inline-flex flex-wrap gap-3">
                                        <Link
                                            prefetch={false}
                                            className={actionClass}
                                            aria-label={`View progress for ${run.name}`}
                                            href={`/projects/${encodeURIComponent(project.id)}/runs/${encodeURIComponent(run.id)}/progress`}
                                        >
                                            {run.status === "Completed"
                                                ? "View Summary"
                                                : "View Progress"}
                                        </Link>
                                        <Link
                                            prefetch={false}
                                            className={actionClass}
                                            aria-label={`Settings for ${run.name}`}
                                            href={`/projects/${encodeURIComponent(project.id)}/runs/${encodeURIComponent(run.id)}/settings`}
                                        >
                                            Settings
                                        </Link>
                                    </span>
                                ) : run.temporary && run.status !== "Completed" ? (
                                    <Link
                                        aria-label={`View progress for ${run.name}`}
                                        href={`/projects/${project.id}/runs/${encodeURIComponent(run.id)}/progress`}
                                        className={actionClass}
                                    >
                                        View Progress
                                    </Link>
                                ) : run.status === "Draft" ? (
                                    <Link
                                        aria-label={`Resume ${run.name}`}
                                        href={`/projects/${project.id}/runs/new?draft=${encodeURIComponent(run.id)}`}
                                        className={actionClass}
                                    >
                                        Resume
                                    </Link>
                                ) : (
                                    <Link
                                        aria-label={`View results for ${run.name}`}
                                        href={`/projects/${project.id}/runs/${encodeURIComponent(run.id)}/results`}
                                        className={actionClass}
                                    >
                                        View Results
                                    </Link>
                                )}
                            </td>
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
}
