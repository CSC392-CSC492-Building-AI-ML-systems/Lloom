"use client";
import type { ExecutionController, ExecutionState } from "@/lib/api/execution-controller";
export default function ExecutionFeedback({
    state,
    controller,
}: {
    state: ExecutionState;
    controller: ExecutionController;
}) {
    return (
        <div className="space-y-2 text-sm text-content-secondary">
            {state.readError && <p role="alert">{state.readError}</p>}
            <p role="status" aria-live="polite">
                {state.notice}
            </p>
            <div className="flex flex-wrap gap-4">
                <button
                    type="button"
                    disabled={state.loading || !!state.mutation}
                    onClick={() => void controller.checkStatus()}
                    className="min-h-11 text-primary underline disabled:opacity-50"
                >
                    {state.loading ? "Checking status..." : "Check Status"}
                </button>
                {state.uncertain && state.checkedUncertainty && (
                    <button
                        type="button"
                        disabled={state.loading || !!state.readError}
                        onClick={() => controller.allowAnotherRequest()}
                        className="min-h-11 text-primary underline disabled:opacity-50"
                    >
                        Allow another explicit request
                    </button>
                )}
            </div>
            {state.uncertain && (
                <p>
                    Unchanged status does not prove that a delayed request was rejected. No
                    execution request is retried automatically.
                </p>
            )}
        </div>
    );
}
