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
