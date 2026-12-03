"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import useRunExecution from "@/hooks/useRunExecution";
import ExecutionFeedback from "@/components/ExecutionFeedback";
import type { ProjectDetail } from "@/lib/api/types";
import type { RunDetail } from "@/lib/api/run-contract";
import RunReview from "./RunReview";

export default function BackendRunReview({
    project,
    initial,
}: {
    project: ProjectDetail;
    initial: RunDetail;
}) {
    const { state, controller } = useRunExecution(initial);
    const router = useRouter();
    const path = `/projects/${encodeURIComponent(project.id)}/runs/${encodeURIComponent(initial.id)}`;
    return (
        <>
            {state.run.status === "Draft" ? (
                <RunReview
                    configuration={state.run.configuration}
                    estimatedCost={state.run.estimatedCost}
                    datasets={project.datasets}
                    projectId={project.id}
                    model={state.run.model}
                    configureHref={`${path}/edit`}
                    startDisabled={
                        !!state.mutation ||
                        state.uncertain ||
                        !!state.readError ||
                        !!state.awaitingJobId
                    }
                    starting={!!state.mutation}
                    onStart={() => {
                        void controller.execute("start").then((accepted) => {
                            if (accepted) router.push(`${path}/progress`);
                        });
                    }}
                />
            ) : (
                <section className="mt-5 rounded-[14px] border border-outline bg-surface p-5">
                    <h2 className="text-xl font-medium">This run is {state.run.status}</h2>
                    <Link
                        prefetch={false}
                        href={`${path}/progress`}
                        className="mt-3 inline-block min-h-11 text-primary underline"
                    >
                        Open Progress
                    </Link>
                </section>
            )}
            <ExecutionFeedback state={state} controller={controller} />
        </>
    );
}
