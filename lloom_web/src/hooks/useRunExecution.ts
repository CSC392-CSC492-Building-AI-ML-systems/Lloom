"use client";
import { useEffect, useState, useSyncExternalStore } from "react";
import { ExecutionController, ExecutionRequestError } from "@/lib/api/execution-controller";
import { publicRun, jobFromApi } from "@/lib/api/execution-contract";
import { runFromApi } from "@/lib/api/run-contract";
import type { RunDetail } from "@/lib/api/run-contract";

export default function useRunExecution(initial: RunDetail) {
    const [controller] = useState(() => {
        const path = `/api/projects/${encodeURIComponent(initial.projectId)}/runs/${encodeURIComponent(initial.id)}`;
        async function request(url: string, signal: AbortSignal, init: RequestInit = {}) {
            const response = await fetch(url, {
                ...init,
                cache: "no-store",
                signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
            });
            if (!response.ok) throw new ExecutionRequestError(response.status);
            return response.json() as Promise<unknown>;
        }
        return new ExecutionController(initial, {
            read: async (signal) => {
                const run = runFromApi(await request(path, signal));
                if (!run || run.id !== initial.id || run.projectId !== initial.projectId)
                    throw new ExecutionRequestError();
                return publicRun(run);
            },
            mutate: async (intent, expectedJobId, signal) => {
                const body = await request(
                    `${path}/${intent === "cancel" ? "cancel" : "start"}`,
                    signal,
                    {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ intent, expectedJobId }),
                    },
                );
                if (intent === "cancel") {
                    const job = jobFromApi(body);
                    if (!job) throw new ExecutionRequestError();
                    return job;
                }
                if (
                    typeof body !== "object" ||
                    body === null ||
                    !("jobId" in body) ||
                    typeof body.jobId !== "string" ||
                    !body.jobId
                )
                    throw new ExecutionRequestError();
                return { jobId: body.jobId };
            },
        });
    });
    const state = useSyncExternalStore(
        controller.subscribe,
        controller.getSnapshot,
        controller.getSnapshot,
    );
    useEffect(() => {
        controller.setVisible(document.visibilityState !== "hidden");
        controller.start();
        const visible = () => controller.setVisible(document.visibilityState !== "hidden");
        const focus = () => {
            void controller.checkStatus();
        };
        document.addEventListener("visibilitychange", visible);
        window.addEventListener("focus", focus);
        return () => {
            document.removeEventListener("visibilitychange", visible);
            window.removeEventListener("focus", focus);
            controller.stop();
        };
    }, [controller]);
    return { state, controller };
}
