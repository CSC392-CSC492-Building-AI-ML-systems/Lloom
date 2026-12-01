import type {
    RunConfiguration,
    ConfigurationErrors,
} from "@/app/projects/[projectId]/runs/new/run-configuration";

export type RunStatus = "Draft" | "Pending" | "Running" | "Completed" | "Failed" | "Cancelled";
export type RunInput = Omit<RunConfiguration, "targetConcepts"> & {
    targetConcepts: string | number;
    name?: string | null;
};
export type RunDetail = {
    id: string;
    name: string;
    projectId: string;
    datasetId: string;
    created: string;
    status: RunStatus;
    configuration: RunConfiguration;
    estimatedCost: number | null;
    actualCost: number | null;
    model: { provider: string; model: string } | null;
    latestJob: {
        id: string;
        status: Exclude<RunStatus, "Draft">;
        step: string | null;
        done: number;
        total: number;
        error: string | null;
    } | null;
};

function record(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
const statuses: string[] = ["Draft", "Pending", "Running", "Completed", "Failed", "Cancelled"];
const nullableString = (value: unknown) => value === null || typeof value === "string";
const cost = (value: unknown) =>
    value === null || (typeof value === "number" && Number.isFinite(value) && value >= 0);

export function configurationFromApi(value: unknown): RunConfiguration | undefined {
    if (
        !record(value) ||
        !["datasetId", "textColumn", "documentIdColumn", "seedPhrase"].every(
            (key) => typeof value[key] === "string",
        ) ||
        !(
            typeof value.targetConcepts === "string" ||
            (typeof value.targetConcepts === "number" && Number.isSafeInteger(value.targetConcepts))
        ) ||
        typeof value.synthesisRounds !== "number" ||
        !Number.isInteger(value.synthesisRounds) ||
        typeof value.automaticReview !== "boolean"
    )
        return;
    return {
        datasetId: value.datasetId as string,
        textColumn: value.textColumn as string,
        documentIdColumn: value.documentIdColumn as string,
        seedPhrase: value.seedPhrase as string,
        targetConcepts: String(value.targetConcepts),
        synthesisRounds: value.synthesisRounds,
        automaticReview: value.automaticReview,
    };
}

export function runFromApi(value: unknown): RunDetail | undefined {
    if (
        !record(value) ||
        !["id", "name", "projectId", "datasetId", "created"].every(
            (key) => typeof value[key] === "string",
        ) ||
        !Number.isFinite(Date.parse(String(value.created))) ||
        !statuses.includes(String(value.status)) ||
        !cost(value.estimatedCost) ||
        !cost(value.actualCost)
    )
        return;
    const configuration = configurationFromApi(value.configuration);
    if (!configuration || configuration.datasetId !== value.datasetId) return;
    if (
        value.model !== null &&
        (!record(value.model) ||
            typeof value.model.provider !== "string" ||
            typeof value.model.model !== "string")
    )
        return;
    const job = value.latestJob;
    if (
        job !== null &&
        (!record(job) ||
            typeof job.id !== "string" ||
            !statuses.slice(1).includes(String(job.status)) ||
            !nullableString(job.step) ||
            !nullableString(job.error) ||
            !Number.isInteger(job.done) ||
            Number(job.done) < 0 ||
            !Number.isInteger(job.total) ||
            Number(job.total) < 0)
    )
        return;
    return { ...value, configuration } as RunDetail;
}

// Only known configuration fields/messages cross the mutation boundary.
const fieldMessages: Partial<Record<keyof RunConfiguration, string>> = {
    datasetId: "Select a dataset.",
    textColumn: "Select a text column from this dataset.",
    documentIdColumn: "Select an ID column from this dataset.",
    targetConcepts: "Enter a positive whole number.",
    synthesisRounds: "Select an available number of rounds.",
    seedPhrase: "Enter a valid seed phrase.",
    automaticReview: "Select a valid review setting.",
};
export function runFieldErrors(detail: unknown): ConfigurationErrors {
    const errors: ConfigurationErrors = {};
    const keys = Array.isArray(detail)
        ? detail.flatMap((issue) =>
              record(issue) && Array.isArray(issue.loc) ? [issue.loc.at(-1)] : [],
          )
        : record(detail)
          ? Object.keys(detail)
          : [];
    for (const key of keys) {
        if (typeof key !== "string" || !Object.hasOwn(fieldMessages, key)) continue;
        const field = key as keyof RunConfiguration;
        const backendMessage =
            record(detail) && typeof detail[key] === "string" ? detail[key] : undefined;
        const safeDynamicMessage =
            backendMessage &&
            backendMessage.length <= 500 &&
            ((field === "targetConcepts" &&
                /^Enter a whole number from \d+ to \d+\.$/.test(backendMessage)) ||
                (field === "seedPhrase" &&
                    /^Seed phrase must be \d+ characters or fewer\.$/.test(backendMessage)) ||
                (field === "documentIdColumn" &&
                    [
                        "Choose an ID column that is different from the text column.",
                        "Every row needs its own ID. This column has missing or repeated values.",
                    ].includes(backendMessage)) ||
                (field === "textColumn" &&
                    (/^Document text in row [\d,]+ exceeds [\d,]+ characters\. Edit the source dataset and upload it again; LLooM does not truncate documents\.$/.test(
                        backendMessage,
                    ) ||
                        /^The selected text column exceeds the configured (?:[\d,.]+ MiB|[\d,]+ bytes) analysis text limit\. Choose a smaller dataset or a different text column\.$/.test(
                            backendMessage,
                        ))));
        errors[field] = safeDynamicMessage ? backendMessage! : fieldMessages[field];
    }

    return errors;
}
