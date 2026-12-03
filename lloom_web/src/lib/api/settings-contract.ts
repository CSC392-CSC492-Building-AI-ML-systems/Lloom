export type ModelMetadata = {
    provider: "openai" | "other";
    model: string;
    hasKey: boolean;
    credentialSource: "saved" | "development" | "none";
    baseUrl?: string;
};
export type ModelSettingsInput = { provider: "openai"; model: string; apiKey: string };
export type ConnectionResult = { ok: boolean; error: string | null };

export function isModelMetadata(value: unknown): value is ModelMetadata {
    if (typeof value !== "object" || value === null) return false;
    const item = value as Record<string, unknown>;
    return (
        (item.provider === "openai" || item.provider === "other") &&
        typeof item.model === "string" &&
        typeof item.hasKey === "boolean" &&
        (item.credentialSource === "saved" ||
            item.credentialSource === "development" ||
            item.credentialSource === "none") &&
        (item.baseUrl === undefined || typeof item.baseUrl === "string")
    );
}

export const blankKeyError =
    "Enter an API key. A blank key can only preserve a previously saved UI key.";
export const invalidSettingsError =
    "Invalid model settings. Select a supported OpenAI model and enter a valid API key value.";
export const settingsRequestError =
    "Unable to load or save model settings. Check the backend configuration and try again.";
export const settingsMessages = [
    blankKeyError,
    "No model configured",
    invalidSettingsError,
    "Unable to connect to the backend. Check that it is running and try again.",
    "The backend request timed out. Please try again.",
    settingsRequestError,
    "Authentication failed. Check the API key and account permissions.",
    "The provider rejected the request due to rate or quota limits. Try again later.",
    "The model or API endpoint is unavailable. Check the configured model.",
    "The connection test timed out. Check the provider and try again.",
    "Unable to connect to the provider. Check the endpoint and network.",
    "The connection test failed. Check the model, credentials and provider configuration.",
] as const;

// Never display arbitrary backend/provider strings, even on unexpected responses.
export function safeSettingsMessage(value: unknown): string {
    return typeof value === "string" && settingsMessages.some((message) => message === value)
        ? value
        : settingsRequestError;
}
