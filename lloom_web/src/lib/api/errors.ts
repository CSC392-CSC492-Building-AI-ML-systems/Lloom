export class ApiError extends Error {
    constructor(
        message: string,
        public readonly kind: "http" | "connection" | "timeout" | "response",
        public readonly status?: number,
        public readonly detail?: unknown,
        public readonly retryAfter?: string | null,
    ) {
        super(message);
        this.name = "ApiError";
    }
}

export function errorDetail(body: unknown): string | undefined {
    if (typeof body !== "object" || body === null || !("detail" in body)) return;
    if (typeof body.detail === "string") return body.detail;
    if (Array.isArray(body.detail)) {
        return (
            body.detail
                .flatMap((issue: unknown) =>
                    typeof issue === "object" &&
                    issue !== null &&
                    "msg" in issue &&
                    typeof issue.msg === "string"
                        ? [issue.msg]
                        : [],
                )
                .join("; ") || undefined
        );
    }
    if (typeof body.detail === "object" && body.detail !== null) {
        const messages = Object.entries(body.detail)
            .filter((entry): entry is [string, string] => typeof entry[1] === "string")
            .map(([field, message]) => `${field}: ${message.slice(0, 500)}`);
        return messages.join("; ") || undefined;
    }
}
