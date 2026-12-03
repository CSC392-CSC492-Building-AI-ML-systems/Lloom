import type { RunDetail } from "@/lib/api/run-contract";

export function runNameError(name: string) {
    return name.trim() ? "" : "Enter a run name.";
}

export function canConfirmRunDeletion(typedName: string, persistedName: string) {
    return typedName === persistedName;
}

export function duplicateDraftPayload(run: RunDetail) {
    const config = run.configuration;
    return {
        datasetId: config.datasetId,
        textColumn: config.textColumn,
        documentIdColumn: config.documentIdColumn,
        targetConcepts: config.targetConcepts,
        seedPhrase: config.seedPhrase,
        synthesisRounds: config.synthesisRounds,
        automaticReview: config.automaticReview,
        name: `${run.name} (Copy)`,
    };
}

export function runDeletionFeedback(status: number) {
    return status === 409
        ? "This run or one of its jobs is still active. Open Progress to check its status or cancel it, then try again."
        : status === 404
          ? "Run not found. It may already have been deleted."
          : "Unable to delete this run. Please try again.";
}
