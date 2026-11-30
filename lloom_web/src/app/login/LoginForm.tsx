"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

function safeReturnTo(value: string) {
    return value.startsWith("/") && !value.startsWith("//") && !value.includes("\\") ? value : "/";
}

export default function LoginForm({
    returnTo,
    initialError,
    showDevelopmentSignIn,
}: {
    returnTo: string;
    initialError: string;
    showDevelopmentSignIn: boolean;
}) {
    const [error, setError] = useState(initialError);
    const [busy, setBusy] = useState(false);
    const router = useRouter();

    async function developmentSignIn() {
        setBusy(true);
        setError("");
        try {
            const start = await fetch(
                `/api/auth/development/start?returnTo=${encodeURIComponent(safeReturnTo(returnTo))}`,
                { cache: "no-store", redirect: "manual" },
            );
            if (!start.ok) throw new Error("Local sign-in is unavailable.");
            const { state, returnTo: redirectTo } = await start.json();
            const finish = await fetch("/api/auth/development/session", {
                method: "POST",
                cache: "no-store",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ state }),
            });
            if (!finish.ok) throw new Error("Local sign-in could not be verified.");
            router.push(safeReturnTo(typeof redirectTo === "string" ? redirectTo : returnTo));
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : "Local sign-in failed.");
            setBusy(false);
        }
    }

    return (
        <div className="mt-7">
            {error && (
                <p
                    role="alert"
                    className="mb-4 rounded-lg bg-surface-subtle p-3 text-sm text-danger"
                >
                    {error}
                </p>
            )}
            <a
                href={`/api/auth/google/start?returnTo=${encodeURIComponent(safeReturnTo(returnTo))}`}
                aria-disabled={busy}
                className="flex min-h-12 w-full items-center justify-center rounded-lg bg-primary px-4 font-medium text-on-primary hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
            >
                Continue with Google
            </a>
            {showDevelopmentSignIn && (
                <button
                    type="button"
                    disabled={busy}
                    onClick={developmentSignIn}
                    className="mt-3 min-h-11 w-full rounded-lg border border-outline px-4 font-medium hover:bg-surface-subtle disabled:opacity-60"
                >
                    {busy ? "Signing in…" : "Continue with local development account"}
                </button>
            )}
        </div>
    );
}
