export function canDeleteDataset(referenceCount: number): boolean {
    return referenceCount === 0;
}

export function datasetReferenceMessage(referenceCount: number): string {
    return referenceCount === 1
        ? "This dataset is referenced by 1 existing run and cannot be deleted."
        : `This dataset is referenced by ${referenceCount} existing runs and cannot be deleted.`;
}

export function canCreateRun(datasetCount: number): boolean {
    return datasetCount > 0;
}

export function canSubmitDatasetUpload(files: { status: string }[]): boolean {
    return files.length > 0 && files.every((file) => file.status === "Valid");
}

export function datasetDeleteError(status: number, detail?: string): string {
    if (status === 409)
        return detail || "This dataset is now referenced by a run and cannot be deleted.";
    if (status === 404)
        return "This dataset or project is no longer available. Refresh the project.";
    return detail || "Unable to delete this dataset. Please try again.";
}
