"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import type { CurrentUser } from "@/lib/api/auth";
import { isModelMetadata } from "@/lib/api/settings-contract";
import type { ModelMetadata } from "@/lib/api/settings-contract";

type Mutation = "load" | "credentials" | "logout" | "delete-account" | null;
const DELETE_PHRASE = "DELETE MY ACCOUNT";

function errorMessage(body: unknown, fallback: string) {
    if (typeof body !== "object" || body === null || !("detail" in body)) return fallback;
    if (
        body.detail ===
        "An analysis is pending or running. Wait for it to finish or cancel it before deleting your account."
    )
        return "An analysis is pending or running. Wait for it to finish or cancel it before deleting your account.";
    return fallback;
}

export default function AccountSettingsForm({
    user,
    initialMetadata,
    initialError,
}: {
    user: CurrentUser;
    initialMetadata: ModelMetadata | null;
    initialError: string;
}) {
    const router = useRouter();
    const [metadata, setMetadata] = useState<ModelMetadata | null>(initialMetadata);
    const [pending, setPending] = useState<Mutation>(null);
    const [error, setError] = useState(initialError);
    const [notice, setNotice] = useState("");
    const [confirmCredentials, setConfirmCredentials] = useState(false);
    const [deletePhrase, setDeletePhrase] = useState("");
    const operation = useRef<AbortController | null>(null);

    async function load(signal?: AbortSignal) {
        try {
            const response = await fetch("/api/settings/models", {
                cache: "no-store",
                signal: signal
                    ? AbortSignal.any([signal, AbortSignal.timeout(15_000)])
                    : AbortSignal.timeout(15_000),
            });
            const body: unknown = await response.json();
            if (response.status === 401) {
                router.replace(
                    `/login?error=session_expired&returnTo=${encodeURIComponent("/settings/account")}`,
                );
                return;
            }
            if (!response.ok || !isModelMetadata(body))
                throw new Error("Unable to load account settings. Please try again.");
            setMetadata(body);
            setError("");
        } catch (cause) {
            if (signal?.aborted) return;
            setError(
                cause instanceof Error
                    ? cause.message
                    : "Unable to load account settings. Please try again.",
            );
        } finally {
            setPending(null);
        }
    }

    async function removeCredentials() {
        if (pending || operation.current || !confirmCredentials) return;
        const controller = new AbortController();
        operation.current = controller;
        setPending("credentials");
        setError("");
        setNotice("");
        try {
            const response = await fetch("/api/settings/models", {
                method: "DELETE",
                cache: "no-store",
                signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]),
            });
            const body: unknown = response.status === 204 ? null : await response.json();
            if (response.status === 401) {
                router.replace(
                    `/login?error=session_expired&returnTo=${encodeURIComponent("/settings/account")}`,
                );
                return;
            }
            if (!response.ok)
                throw new Error(
                    errorMessage(body, "Unable to remove the saved credential. Please try again."),
                );
            setConfirmCredentials(false);
            setNotice(
                "Saved API credential removed. This does not revoke the key with your provider.",
            );
            await load(controller.signal);
        } catch (cause) {
            if (!controller.signal.aborted)
                setError(
                    cause instanceof Error
                        ? cause.message
                        : "Unable to remove the saved credential. Please try again.",
                );
        } finally {
            if (operation.current === controller) operation.current = null;
            setPending(null);
        }
    }

    async function signOut() {
        if (pending || operation.current) return;
        const controller = new AbortController();
        operation.current = controller;
        setPending("logout");
        setError("");
        try {
            const response = await fetch("/api/auth/logout", { method: "POST", cache: "no-store" });
            if (response.status === 401 || response.ok) {
                router.replace("/login");
                return;
            }
            throw new Error("Sign out failed. Please try again.");
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : "Sign out failed. Please try again.");
            setPending(null);
        } finally {
            if (operation.current === controller) operation.current = null;
        }
    }

    async function deleteAccount() {
        if (pending || operation.current || deletePhrase !== DELETE_PHRASE) return;
        const controller = new AbortController();
        operation.current = controller;
        setPending("delete-account");
        setError("");
        try {
            const response = await fetch("/api/auth/account", {
                method: "DELETE",
                cache: "no-store",
                signal: AbortSignal.any([controller.signal, AbortSignal.timeout(20_000)]),
            });
            if (response.status === 204) {
                router.replace("/login?account_deleted=1");
                router.refresh();
                return;
            }
            const body: unknown = await response.json().catch(() => null);
            if (response.status === 401) {
                router.replace(
                    `/login?error=session_expired&returnTo=${encodeURIComponent("/settings/account")}`,
                );
                return;
            }
            throw new Error(
                errorMessage(body, "Unable to delete the LLooM account. Please try again."),
            );
        } catch (cause) {
            if (!controller.signal.aborted)
                setError(
                    cause instanceof Error
                        ? cause.message
                        : "Unable to delete the LLooM account. Please try again.",
                );
        } finally {
            if (operation.current === controller) operation.current = null;
            setPending(null);
        }
    }

    const busy = pending !== null;
    const isGoogleAccount = user.identityProvider === "google";
    const inputClass =
        "min-h-11 w-full rounded-md border border-outline bg-surface px-3 text-content focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary";
    const sectionClass = "mt-6 rounded-xl border border-outline bg-surface p-5 md:p-6";

    return (
        <div className="max-w-3xl">
            <section className={sectionClass} aria-labelledby="account-info-title">
                <h2 id="account-info-title" className="text-lg font-medium">
                    {isGoogleAccount ? "Google account" : "Development account"}
                </h2>
                <p className="mt-1 text-sm text-content-secondary">
                    Read-only information from the identity used to sign in.
                </p>
                <dl className="mt-5 grid gap-4 sm:grid-cols-2">
                    <div>
                        <dt className="text-sm text-content-secondary">Name</dt>
                        <dd className="mt-1 break-words">{user.name || "Not provided"}</dd>
                    </div>
                    <div>
                        <dt className="text-sm text-content-secondary">Email</dt>
                        <dd className="mt-1 break-words">{user.email || "Not provided"}</dd>
                    </div>
                    <div>
                        <dt className="text-sm text-content-secondary">Email verification</dt>
                        <dd className="mt-1">
                            {isGoogleAccount
                                ? user.emailVerified
                                    ? "Verified by Google"
                                    : "Not verified"
                                : "Not applicable"}
                        </dd>
                    </div>
                    <div>
                        <dt className="text-sm text-content-secondary">Sign-in method</dt>
                        <dd className="mt-1">
                            {isGoogleAccount ? "Google" : "Local development account"}
                        </dd>
                    </div>
                </dl>
                <button
                    type="button"
                    onClick={() => void signOut()}
                    disabled={busy}
                    className="mt-5 min-h-11 rounded-md border border-outline px-4 font-medium hover:bg-surface-subtle disabled:opacity-60"
                >
                    {pending === "logout" ? "Signing out…" : "Sign out"}
                </button>
            </section>

            <section className={sectionClass} aria-labelledby="model-credentials-title">
                <h2 id="model-credentials-title" className="text-lg font-medium">
                    Model credentials
                </h2>
                <p className="mt-1 text-sm text-content-secondary">
                    {pending === "load"
                        ? "Checking credential status…"
                        : metadata?.credentialSource === "saved"
                          ? "A saved API credential is configured."
                          : metadata?.credentialSource === "development"
                            ? "Model access is provided by local developer environment settings; no saved account credential is present."
                            : "No model credential is configured."}
                </p>
                {error && (
                    <p role="alert" className="mt-3 text-sm text-danger">
                        {error}
                    </p>
                )}
                {notice && (
                    <p role="status" className="mt-3 text-sm text-content-secondary">
                        {notice}
                    </p>
                )}
                <div className="mt-4 flex flex-wrap gap-3">
                    <Link
                        href="/settings/models"
                        className="inline-flex min-h-11 items-center rounded-md bg-primary px-4 font-medium text-on-primary hover:opacity-90"
                    >
                        Open Model Settings
                    </Link>
                    {metadata?.credentialSource === "saved" && !confirmCredentials && (
                        <button
                            type="button"
                            disabled={busy}
                            onClick={() => {
                                setError("");
                                setConfirmCredentials(true);
                            }}
                            className="min-h-11 rounded-md border border-outline px-4 font-medium hover:bg-surface-subtle disabled:opacity-60"
                        >
                            Remove saved API key
                        </button>
                    )}
                    {confirmCredentials && (
                        <>
                            <p className="basis-full text-sm text-content-secondary">
                                This removes the encrypted credential from LLooM without changing
                                your projects or results. It does not revoke the key with your
                                provider.
                            </p>
                            <button
                                type="button"
                                disabled={busy}
                                onClick={() => void removeCredentials()}
                                className="min-h-11 rounded-md border border-danger px-4 font-medium text-danger disabled:opacity-60"
                            >
                                {pending === "credentials" ? "Removing…" : "Confirm removal"}
                            </button>
                            <button
                                type="button"
                                disabled={busy}
                                onClick={() => setConfirmCredentials(false)}
                                className="min-h-11 rounded-md border border-outline px-4 disabled:opacity-60"
                            >
                                Keep credential
                            </button>
                        </>
                    )}
                </div>
                {error && pending === null && (
                    <button
                        type="button"
                        onClick={() => {
                            setPending("load");
                            setError("");
                            void load();
                        }}
                        className="mt-3 text-sm text-primary underline"
                    >
                        Retry
                    </button>
                )}
            </section>

            <section
                className="mt-8 rounded-xl border-2 border-danger/60 bg-surface p-5 md:p-6"
                aria-labelledby="delete-account-title"
            >
                <h2 id="delete-account-title" className="text-lg font-semibold text-danger">
                    Delete LLooM account
                </h2>
                <p className="mt-2 text-sm text-content-secondary">
                    This permanently deletes your LLooM account and its application data, including
                    projects, uploaded datasets, analyses, saved results, model credentials, and all
                    LLooM sessions. This does not delete your Google account.
                </p>
                <p className="mt-3 text-sm text-content-secondary">
                    An analysis job that is Pending or Running prevents deletion. Wait for it to
                    finish or cancel it first.
                </p>
                <label
                    htmlFor="delete-account-confirmation"
                    className="mt-5 block text-sm font-medium"
                >
                    Type <span className="font-mono">{DELETE_PHRASE}</span> to confirm
                </label>
                <input
                    id="delete-account-confirmation"
                    value={deletePhrase}
                    onChange={(event) => setDeletePhrase(event.target.value)}
                    autoComplete="off"
                    disabled={busy}
                    className={`${inputClass} mt-2 max-w-md`}
                />
                <button
                    type="button"
                    disabled={busy || deletePhrase !== DELETE_PHRASE}
                    onClick={() => void deleteAccount()}
                    className="mt-4 min-h-11 rounded-md bg-danger px-4 font-medium text-white hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
                >
                    {pending === "delete-account"
                        ? "Deleting account…"
                        : "Permanently delete LLooM account"}
                </button>
            </section>
        </div>
    );
}
