import "server-only";
import { cookies, headers } from "next/headers";

const DEFAULT_TIMEOUT_MS = 10_000;

import { ApiError, errorDetail } from "./errors";
export { ApiError } from "./errors";

type ApiRequestOptions = RequestInit & { timeoutMs?: number };

// Return unknown: endpoint functions validate the contract before exposing typed data.
async function requestBackend<T>(
    path: string,
    options: ApiRequestOptions,
    consume: (response: Response) => Promise<T>,
): Promise<T> {
    const { timeoutMs = DEFAULT_TIMEOUT_MS, signal, ...init } = options;
    const timeout = AbortSignal.timeout(timeoutMs);
    const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
    const baseUrl = process.env.LLOOM_API_BASE_URL || "http://localhost:8000";

    try {
        let authCookies = "";
        let origin: string | null = null;
        try {
            const [cookieStore, requestHeaders] = await Promise.all([cookies(), headers()]);
            authCookies = ["lloom_session", "lloom_csrf", "lloom_oauth_transaction"]
                .map((name) => {
                    const value = cookieStore.get(name)?.value;
                    return value ? `${name}=${value}` : "";
                })
                .filter(Boolean)
                .join("; ");
            origin = requestHeaders.get("origin");
        } catch {
            // Unit tests and non-request callers can exercise API contracts without a Next request context.
        }
        const forwardedHeaders = new Headers(init.headers);
        if (authCookies) forwardedHeaders.set("Cookie", authCookies);
        if (origin && !forwardedHeaders.has("Origin")) forwardedHeaders.set("Origin", origin);
        const response = await fetch(`${baseUrl.replace(/\/+$/, "")}/${path.replace(/^\/+/, "")}`, {
            ...init,
            headers: forwardedHeaders,
            cache: "no-store",
            signal: requestSignal,
        });
        return await consume(response);
    } catch (error) {
        if (error instanceof ApiError) throw error;
        if (signal?.aborted) throw error;
        if (timeout.aborted)
            throw new ApiError("The backend request timed out. Please try again.", "timeout");
        throw new ApiError(
            "Unable to connect to the backend. Check that it is running and try again.",
            "connection",
        );
    }
}

export function requestJson(path: string, options: ApiRequestOptions = {}): Promise<unknown> {
    return requestBackend(path, options, async (response) => {
        const text = await response.text();
        let body: unknown;
        try {
            body = text ? JSON.parse(text) : undefined;
        } catch {
            if (response.ok)
                throw new ApiError("The backend returned an invalid response.", "response");
        }
        if (!response.ok) {
            throw new ApiError(
                errorDetail(body) || `Backend request failed (HTTP ${response.status}).`,
                "http",
                response.status,
                typeof body === "object" && body !== null && "detail" in body
                    ? body.detail
                    : undefined,
            );
        }
        return body;
    });
}

// Downloads retain a streaming body; callers validate status and headers.
export function requestResponse(path: string, options: ApiRequestOptions = {}) {
    return requestBackend(path, options, async (response) => response);
}
