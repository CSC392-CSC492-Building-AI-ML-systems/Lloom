"use client";
import { createContext, useContext, useMemo } from "react";
import type { ReactNode } from "react";
import type { ProjectFixture } from "@/fixtures/projects";
import type { RunDetail } from "@/lib/api/run-contract";
import type { RunResults } from "@/lib/results/types";
import { getResultsIndex } from "@/lib/results/selectors";
import { useFixtureRunResults } from "./useRunResults";
export type ResultsProject = { id: string; name: string; datasets: { id: string; name: string }[] };
type ResultsValue = {
    project: ResultsProject;
    runId: string;
    source: "demo" | "backend";
    results?: RunResults;
    status?: string;
    temporary?: boolean;
    name: string;
    estimatedCost: number | null;
    actualCost: number | null;
    model?: RunDetail["model"];
    configuration?: RunDetail["configuration"];
};
const Context = createContext<ResultsValue | null>(null);
export function BackendResultsProvider({
    project,
    run,
    results,
    children,
}: {
    project: ResultsProject;
    run: RunDetail;
    results: RunResults;
    children: ReactNode;
}) {
    const value = useMemo(
        () => ({
            project,
            runId: run.id,
            source: "backend" as const,
            results,
            status: run.status,
            name: run.name,
            estimatedCost: run.estimatedCost,
            actualCost: run.actualCost,
            model: run.model,
            configuration: run.configuration,
        }),
        [project, run, results],
    );
    getResultsIndex(results);
    return <Context value={value}>{children}</Context>;
}
export function FixtureResultsProvider({
    project,
    runId,
    children,
}: {
    project: ProjectFixture;
    runId: string;
    children: ReactNode;
}) {
    const data = useFixtureRunResults(project, runId);
    return (
        <Context value={{ ...data, temporary: !!data.temporary, project, runId, source: "demo" }}>
            {children}
        </Context>
    );
}
export function useResults() {
    const value = useContext(Context);
    if (!value) throw new Error("Results provider unavailable");
    return value;
}
