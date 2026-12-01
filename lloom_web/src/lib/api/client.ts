import "server-only";
import { cookies, headers } from "next/headers";

const DEFAULT_TIMEOUT_MS = 10_000;

import { ApiError, errorDetail } from "./errors";
export { ApiError } from "./errors";

export class UploadTooLargeError extends Error {}

export async function configuredRequestBodyLimit(): Promise<number> {
    const result = await requestJson("/limits", { cache: "no-store" });
    if (
        typeof result !== "object" ||
        result === null ||
        !("requestBodyBytes" in result) ||
        !Number.isSafeInteger(result.requestBodyBytes) ||
        Number(result.requestBodyBytes) <= 0
    ) {
        throw new ApiError("The backend upload limits could not be loaded.", "response");
    }
    return Number(result.requestBodyBytes);
}

/** Forward multipart uploads without parsing and rebuilding them in Next. */
export async function forwardUploadRequest(request: Request, path: string, maxBytes: number) {
    let tooLarge = false;
    const source = request.body?.getReader();
    let sent = 0;
    const body = source
        ? new ReadableStream<Uint8Array>({
              async pull(controller) {
                  try {
                      const next = await source.read();
                      if (next.done) {
                          controller.close();
                          return;
                      }
                      sent += next.value.byteLength;
                      if (sent > maxBytes) {
                          tooLarge = true;
                          await source.cancel();
                          controller.error(new UploadTooLargeError());
                          return;
                      }
                      controller.enqueue(next.value);
                  } catch (error) {
                      controller.error(error);
                  }
              },
              async cancel(reason) {
                  await source.cancel(reason);
              },
          })
        : null;

    const baseUrl = process.env.LLOOM_API_BASE_URL || "http://localhost:8000";
    const forwardedHeaders = new Headers();
    const contentType = request.headers.get("content-type");
    if (contentType) forwardedHeaders.set("content-type", contentType);
    let origin: string | null = request.headers.get("origin");
    try {
        const [cookieStore, requestHeaders] = await Promise.all([cookies(), headers()]);
        const authCookies = ["lloom_session", "lloom_csrf", "lloom_oauth_transaction"]
            .map((name) => {
                const value = cookieStore.get(name)?.value;
                return value ? `${name}=${value}` : "";
            })
            .filter(Boolean)
            .join("; ");
        if (authCookies) forwardedHeaders.set("cookie", authCookies);
        origin = requestHeaders.get("origin") || origin;
    } catch {
        // Unit tests and non-request callers can exercise streaming contracts without a Next request context.
    }
    if (origin) forwardedHeaders.set("origin", origin);

    try {
        return await fetch(`${baseUrl.replace(/\/+$/, "")}/${path.replace(/^\/+/, "")}`, {
            method: request.method,
            headers: forwardedHeaders,
            body,
            duplex: "half",
            cache: "no-store",
            signal: AbortSignal.timeout(60_000),
        } as RequestInit & { duplex: "half" });
    } catch (error) {
        if (tooLarge) throw new UploadTooLargeError();
        throw error;
    }
}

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
                response.headers.get("retry-after"),
            );
        }
        return body;
    });
}

// Downloads retain a streaming body; callers validate status and headers.
export function requestResponse(path: string, options: ApiRequestOptions = {}) {
    return requestBackend(path, options, async (response) => response);
}
