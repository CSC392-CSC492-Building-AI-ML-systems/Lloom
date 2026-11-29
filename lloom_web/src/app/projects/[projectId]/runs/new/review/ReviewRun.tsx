"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useProjectRuns } from "../../../ProjectRunProvider";
import { useRunConfiguration } from "../RunConfigurationProvider";
import { fixtureModelSettings } from "../configure-run.fixtures";
import { validateConfiguration } from "../run-configuration";
import RunReview from "./RunReview";
export default function ReviewRun() {
    const router = useRouter();
    const { startRun } = useProjectRuns();
    const {
        configuration,
        estimatedCost,
        datasets: datasetFixtures,
        projectId,
        draftQuery,
    } = useRunConfiguration();
    const configureHref = `/projects/${encodeURIComponent(projectId)}/runs/new${draftQuery}`;
    const [notice, setNotice] = useState("");

    function handleStartRun() {
        if (Object.keys(validateConfiguration(configuration, datasetFixtures)).length) return;
        const runId = startRun(configuration);
        if (!runId) {
            setNotice("The configuration is invalid. Return to Configure Run.");
            return;
        }
        router.push(
            `/projects/${encodeURIComponent(projectId)}/runs/${encodeURIComponent(runId)}/progress`,
        );
    }

    return (
        <RunReview
            configuration={configuration}
            estimatedCost={estimatedCost}
            datasets={datasetFixtures}
            projectId={projectId}
            configureHref={configureHref}
            demo
            model={fixtureModelSettings}
            notice={notice}
            onStart={handleStartRun}
        />
    );
}
