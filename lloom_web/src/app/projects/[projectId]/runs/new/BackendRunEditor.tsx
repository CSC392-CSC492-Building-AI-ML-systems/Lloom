import Link from "next/link";
import type { ProjectDetail } from "@/lib/api/types";
import type { RunDetail } from "@/lib/api/run-contract";
import { ConfigurationState } from "./RunConfigurationProvider";
import { createDefaultConfiguration } from "./configure-run.fixtures";
import ConfigureRunForm from "./ConfigureRunForm";

export default function BackendRunEditor({
    project,
    run,
}: {
    project: ProjectDetail;
    run?: RunDetail;
}) {
    if (!project.datasets.length)
        return (
            <section className="rounded-[14px] border border-outline bg-surface p-5 text-content-secondary">
                <p className="font-medium text-content">A dataset is required to create a run.</p>
                <p className="mt-2">
                    Add a CSV or JSON dataset to this project, then return to run configuration.
                </p>
                <Link
                    href={`/projects/${encodeURIComponent(project.id)}`}
                    className="mt-3 inline-block rounded text-primary underline focus-visible:outline-2 focus-visible:outline-primary"
                >
                    Return to project datasets
                </Link>
            </section>
        );

    return (
        <ConfigurationState
            key={`${project.id}:${run?.id ?? "new"}:${run ? JSON.stringify(run.configuration) : ""}`}
            project={project}
            initialConfiguration={
                run?.configuration ?? createDefaultConfiguration(project.datasets)
            }
            draftQuery=""
            draftNotice=""
            demo={false}
        >
            <ConfigureRunForm backend runId={run?.id} />
        </ConfigurationState>
    );
}
