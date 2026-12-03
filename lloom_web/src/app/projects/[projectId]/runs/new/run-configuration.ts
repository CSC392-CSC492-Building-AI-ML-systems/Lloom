import type { DatasetFixture } from "@/fixtures/projects";
export type { DatasetFixture } from "@/fixtures/projects";

export const synthesisRoundOptions = [1, 2, 3] as const;

// Frontend draft state, not a backend request contract.
export type RunConfiguration = {
    datasetId: string;
    textColumn: string;
    documentIdColumn: string;
    targetConcepts: string;
    seedPhrase: string;
    synthesisRounds: number;
    automaticReview: boolean;
};

export type ConfigurationErrors = Partial<Record<keyof RunConfiguration, string>>;
export type AnalysisLimits = {
    targetConceptsMin: number;
    targetConceptsMax: number;
    seedPhraseChars: number;
};

export function validateConfiguration(
    configuration: RunConfiguration,
    datasets: DatasetFixture[],
    limits?: AnalysisLimits,
): ConfigurationErrors {
    const errors: ConfigurationErrors = {};
    const dataset = datasets.find((item) => item.id === configuration.datasetId);
    if (!dataset) errors.datasetId = "Select a dataset.";
    if (!dataset?.textColumns.includes(configuration.textColumn))
        errors.textColumn = "Select a text column from this dataset.";
    if (
        configuration.documentIdColumn &&
        !dataset?.columns.includes(configuration.documentIdColumn)
    )
        errors.documentIdColumn = "Select an ID column from this dataset.";
    // F4 fix
    if (
        configuration.documentIdColumn &&
        configuration.documentIdColumn === configuration.textColumn
    )
        errors.documentIdColumn = "Choose an ID column that is different from the text column.";

    const count = Number(configuration.targetConcepts);
    if (
        !configuration.targetConcepts.trim() ||
        !Number.isSafeInteger(count) ||
        count < (limits?.targetConceptsMin ?? 1) ||
        (limits !== undefined && count > limits.targetConceptsMax)
    )
        errors.targetConcepts = limits
            ? `Enter a whole number from ${limits.targetConceptsMin} to ${limits.targetConceptsMax}.`
            : "Enter a positive whole number.";
    if (limits && configuration.seedPhrase.length > limits.seedPhraseChars)
        errors.seedPhrase = `Seed phrase must be ${limits.seedPhraseChars} characters or fewer.`;
    if (!synthesisRoundOptions.some((round) => round === configuration.synthesisRounds))
        errors.synthesisRounds = "Select an available number of rounds.";
    return errors;
}
