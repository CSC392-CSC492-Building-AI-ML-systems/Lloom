import "server-only";
import { ApiError, requestJson } from "./client";
import { modelOptions } from "@/fixtures/models";
import {
    isModelMetadata,
    safeSettingsMessage,
    invalidSettingsError,
    settingsRequestError,
} from "./settings-contract";
import type { ConnectionResult, ModelSettingsInput } from "./settings-contract";

export function settingsFailure(error: unknown) {
    const status =
        error instanceof ApiError ? (error.status ?? (error.kind === "timeout" ? 504 : 502)) : 500;
    const detail =
        status === 429
            ? "Too many connection tests. Wait before trying again."
            : error instanceof ApiError && status === 422
              ? invalidSettingsError
              : safeSettingsMessage(error instanceof ApiError ? error.message : undefined);
    return { status, detail, retryAfter: error instanceof ApiError ? error.retryAfter : undefined };
}

export function settingsInput(value: unknown): ModelSettingsInput {
    if (typeof value !== "object" || value === null)
        throw new ApiError(invalidSettingsError, "http", 422);
    const body = value as Record<string, unknown>;
    if (
        body.provider !== "openai" ||
        typeof body.model !== "string" ||
        !modelOptions.some((option) => option.value === body.model) ||
        typeof body.apiKey !== "string"
    )
        throw new ApiError(invalidSettingsError, "http", 422);
    return { provider: "openai", model: body.model, apiKey: body.apiKey.trim() };
}

export async function getModelSettings() {
    const result = await requestJson("/settings/models", { cache: "no-store" });
    return metadata(result);
}

function metadata(result: unknown) {
    if (!isModelMetadata(result)) throw new ApiError(settingsRequestError, "response");
    // Only metadata crosses the boundary; discard unexpected fields such as apiKey.
    return {
        provider: result.provider,
        model: result.model,
        hasKey: result.hasKey,
        credentialSource: result.credentialSource,
        ...(result.baseUrl === undefined ? {} : { baseUrl: result.baseUrl }),
    };
}

export async function removeModelCredentials(): Promise<void> {
    await requestJson("/settings/models", { method: "DELETE", cache: "no-store" });
}

export async function saveModelSettings(body: unknown) {
    return metadata(
        await requestJson("/settings/models", {
            method: "PUT",
            cache: "no-store",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(settingsInput(body)),
        }),
    );
}

export async function testModelSettings(body?: unknown): Promise<ConnectionResult> {
    const result = await requestJson("/settings/models/test", {
        method: "POST",
        cache: "no-store",
        timeoutMs: 15_000,
        ...(body == null
            ? {}
            : {
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify(settingsInput(body)),
              }),
    });
    if (
        typeof result !== "object" ||
        result === null ||
        !("ok" in result) ||
        typeof result.ok !== "boolean" ||
        !("error" in result) ||
        (result.error !== null && typeof result.error !== "string")
    )
        throw new ApiError(settingsRequestError, "response");
    return { ok: result.ok, error: result.ok ? null : safeSettingsMessage(result.error) };
}
