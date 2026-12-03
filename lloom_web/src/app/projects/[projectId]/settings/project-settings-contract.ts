export function projectNameError(name: string): string {
    return name.trim() ? "" : "Project name is required.";
}

export function canConfirmProjectDeletion(entered: string, persistedName: string): boolean {
    return entered === persistedName;
}

export function projectDeletionFeedback(status: number, detail?: string) {
    return {
        message:
            detail ||
            (status === 409
                ? "A run is active. Cancel it or wait for it to finish before deleting this project."
                : "Unable to delete the project. Please try again."),
        activeRun: status === 409,
    };
}
