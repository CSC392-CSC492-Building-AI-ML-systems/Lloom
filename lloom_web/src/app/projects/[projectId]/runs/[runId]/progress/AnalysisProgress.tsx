import { stages, stageStatus } from "../../run-simulation";
import type { SimulatedRun } from "../../run-simulation";
import ProgressStages from "./ProgressStages";
export default function AnalysisProgress({ run }: { run: SimulatedRun }) {
    return (
        <ProgressStages
            items={stages.map((stage) => ({ ...stage, status: stageStatus(run, stage.name) }))}
        />
    );
}
