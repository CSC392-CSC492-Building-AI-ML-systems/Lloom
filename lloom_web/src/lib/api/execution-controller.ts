import type { RunDetail } from "./run-contract";
import { activeStatus, retryableStatus, shouldPollRun } from "./execution-contract";
import type { ExecutionIntent, JobDetail } from "./execution-contract";

export type ExecutionState = {
    run: RunDetail;
    loading: boolean;
    readError: string;
    mutation: ExecutionIntent | null;
    notice: string;
    uncertain: boolean;
    checkedUncertainty: boolean;
    awaitingJobId: string | null;
    cancellationJobId: string | null;
};
type Transport = {
    read: (signal: AbortSignal) => Promise<RunDetail>;
    mutate: (
        intent: ExecutionIntent,
        expectedJobId: string | null,
        signal: AbortSignal,
    ) => Promise<{ jobId: string } | JobDetail>;
};
export class ExecutionRequestError extends Error {
    constructor(public status?: number) {
        super("Execution request failed");
    }
}

// One controller per mounted real-run view. No global cache or simulation state.
// Keeping scheduling here makes lifecycle/race tests possible with Node's timers.
export class ExecutionController {
    private state: ExecutionState;
    private listeners = new Set<() => void>();
    private active = false;
    private visible = true;
    private epoch = 0;
    private timer: ReturnType<typeof setTimeout> | undefined;
    private readController: AbortController | null = null;
    private mutationController: AbortController | null = null;
    private uncertainBase: { intent: ExecutionIntent; jobId: string | null } | null = null;
    constructor(
        initial: RunDetail,
        private transport: Transport,
    ) {
        this.state = {
            run: initial,
            loading: false,
            readError: "",
            mutation: null,
            notice: "",
            uncertain: false,
            checkedUncertainty: false,
            awaitingJobId: null,
            cancellationJobId: null,
        };
    }
    getSnapshot = () => this.state;
    subscribe = (listener: () => void) => {
        this.listeners.add(listener);
        return () => {
            this.listeners.delete(listener);
        };
    };
    private update(patch: Partial<ExecutionState>) {
        this.state = { ...this.state, ...patch };
        for (const listener of this.listeners) listener();
    }
    private clearTimer() {
        if (this.timer !== undefined) clearTimeout(this.timer);
        this.timer = undefined;
    }
    private schedule(delay: number) {
        this.clearTimer();
        if (this.active && this.visible && !this.mutationController)
            this.timer = setTimeout(() => {
                void this.checkStatus();
            }, delay);
    }
    start() {
        this.active = true;
        void this.checkStatus();
    }
    stop() {
        this.active = false;
        this.epoch++;
        this.clearTimer();
        this.readController?.abort();
        this.mutationController?.abort();
        // A cancelled browser request is not proof that the mutation was cancelled.
        if (this.state.mutation) {
            this.uncertainBase = {
                intent: this.state.mutation,
                jobId: this.state.run.latestJob?.id ?? null,
            };
            this.state = { ...this.state, uncertain: true, checkedUncertainty: false };
        }
        this.mutationController = null;
        this.state = { ...this.state, mutation: null, loading: false };
    }
    setVisible(visible: boolean) {
        this.visible = visible;
        if (!visible) {
            this.clearTimer();
            this.readController?.abort();
        } else if (this.active) void this.checkStatus();
    }
    async checkStatus() {
        if (!this.active || !this.visible || this.readController || this.mutationController) return;
        this.clearTimer();
        const controller = new AbortController();
        this.readController = controller;
        const epoch = this.epoch;
        this.update({ loading: true });
        let failed = false;
        try {
            const run = await this.transport.read(controller.signal);
            if (!this.active || controller.signal.aborted || epoch !== this.epoch) return;
            const jobId = run.latestJob?.id ?? null;
            const patch: Partial<ExecutionState> = { run, readError: "", awaitingJobId: null };
            if (jobId !== this.state.cancellationJobId || !activeStatus(run.status))
                patch.cancellationJobId = null;
            if (this.uncertainBase) {
                const base = this.uncertainBase;
                const resolved =
                    base.intent === "cancel"
                        ? !activeStatus(run.status)
                        : (jobId !== null && jobId !== base.jobId) ||
                          activeStatus(run.status) ||
                          run.status === "Completed";
                patch.checkedUncertainty = true;
                if (resolved) {
                    this.uncertainBase = null;
                    patch.uncertain = false;
                    patch.notice = "Status refreshed. Showing the authoritative backend attempt.";
                } else
                    patch.notice =
                        "No new acceptance is recorded yet. A delayed request may still be accepted. Check status again before choosing another request.";
            }
            this.update(patch);
        } catch (error) {
            if (!this.active || controller.signal.aborted || epoch !== this.epoch) return;
            failed = true;
            this.update({
                readError:
                    error instanceof ExecutionRequestError && error.status === 404
                        ? "This run is no longer available for this project."
                        : "Connection to run status was lost. The last known status is shown; execution may still be running.",
            });
        } finally {
            if (this.readController === controller) this.readController = null;
            if (this.active && epoch === this.epoch && !controller.signal.aborted) {
                this.update({ loading: false });
                if (failed || shouldPollRun(this.state.run) || this.state.awaitingJobId)
                    this.schedule(failed ? 5000 : 2000);
            } else if (this.active && this.visible && !this.mutationController) this.schedule(0);
        }
    }
    allowAnotherRequest() {
        if (!this.state.checkedUncertainty || this.state.readError || this.state.loading) return;
        this.uncertainBase = null;
        this.update({
            uncertain: false,
            checkedUncertainty: false,
            notice: "Another request is enabled only for your explicit action. A previous delayed request may still be accepted; additional charges are possible.",
        });
    }
    async execute(intent: ExecutionIntent): Promise<boolean> {
        const snapshot = this.state.run;
        if (
            !this.active ||
            this.mutationController ||
            this.state.uncertain ||
            this.state.readError ||
            this.state.awaitingJobId
        )
            return false;
        const eligible =
            intent === "cancel"
                ? activeStatus(snapshot.status) &&
                  this.state.cancellationJobId !== snapshot.latestJob?.id
                : intent === "retry"
                  ? retryableStatus(snapshot.status)
                  : snapshot.status === "Draft";
        if (!eligible) return false;
        this.clearTimer();
        this.epoch++;
        this.readController?.abort();
        const controller = new AbortController();
        this.mutationController = controller;
        const epoch = this.epoch;
        this.update({ mutation: intent, notice: "", checkedUncertainty: false });
        let accepted = false;
        try {
            const result = await this.transport.mutate(
                intent,
                snapshot.latestJob?.id ?? null,
                controller.signal,
            );
            if (!this.active || epoch !== this.epoch || controller.signal.aborted) return false;
            accepted = true;
            if (intent === "cancel") {
                this.update({
                    cancellationJobId:
                        "id" in result ? result.id : (snapshot.latestJob?.id ?? null),
                    notice: "Cancellation requested. Waiting for backend confirmation; charges already incurred are not reversed.",
                });
            } else {
                this.update({
                    awaitingJobId: "jobId" in result ? result.jobId : null,
                    cancellationJobId: null,
                    notice: "Execution request accepted. Retrieving the new attempt.",
                });
            }
        } catch (error) {
            if (!this.active || epoch !== this.epoch || controller.signal.aborted) return false;
            const status = error instanceof ExecutionRequestError ? error.status : undefined;
            if (status === undefined || status >= 500) {
                this.uncertainBase = { intent, jobId: snapshot.latestJob?.id ?? null };
                this.update({
                    uncertain: true,
                    notice: "Unable to confirm acceptance. Check Status before considering another request. Aborting a browser request does not cancel backend processing.",
                });
            } else
                this.update({
                    notice:
                        status === 400
                            ? "Check Model Settings, then refresh run status."
                            : "The action was not accepted in this state. Refreshing status; no automatic retry will occur.",
                });
        } finally {
            if (this.mutationController === controller) {
                this.mutationController = null;
                if (this.active) {
                    this.update({ mutation: null });
                    void this.checkStatus();
                }
            }
        }
        return accepted;
    }
}
