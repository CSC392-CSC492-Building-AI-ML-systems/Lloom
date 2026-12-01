"use client";

import { CircleCheck, CircleX, Eye, EyeOff, LoaderCircle } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent, KeyboardEvent } from "react";
import { modelOptions } from "@/fixtures/models";
import { blankKeyError, isModelMetadata, safeSettingsMessage } from "@/lib/api/settings-contract";
import type { ModelMetadata } from "@/lib/api/settings-contract";

type ConnectionStatus = "idle" | "testing" | "success" | "failure";
type FieldErrors = { provider?: string; model?: string; key?: string };
const controlClass =
    "min-h-11 min-w-0 w-full rounded-[5px] border border-outline bg-surface-subtle px-3 text-[15px] text-content focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ";
const rowClass = "grid items-center gap-2 sm:grid-cols-[144px_minmax(0,1fr)] sm:gap-4";

async function request(path: string, init: RequestInit, controller: AbortController) {
    const response = await fetch(path, {
        ...init,
        cache: "no-store",
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(20_000)]),
    });
    const body: unknown = await response.json();
    if (!response.ok) {
        const detail =
            typeof body === "object" && body !== null && "detail" in body ? body.detail : undefined;
        throw new Error(safeSettingsMessage(detail));
    }
    return body;
}

export default function ModelSettingsForm() {
    const [activeTab, setActiveTab] = useState<"provider" | "advanced">("provider");
    const [metadata, setMetadata] = useState<ModelMetadata | null>(null);
    const [model, setModel] = useState("default");
    const [apiKey, setApiKey] = useState("");
    const [showKey, setShowKey] = useState(false);
    const [status, setStatus] = useState<ConnectionStatus>("idle");
    const [testNotice, setTestNotice] = useState("");
    const [errors, setErrors] = useState<FieldErrors>({});
    const [saveNotice, setSaveNotice] = useState("");
    const [loadError, setLoadError] = useState("");
    const [pending, setPending] = useState<"load" | "save" | "test" | null>("load");
    const [replaceDeveloper, setReplaceDeveloper] = useState(false);
    const operation = useRef<AbortController | null>(null);
    const busy = pending !== null;
    const readOnly = metadata?.provider === "other" && !replaceDeveloper;
    const providerId = readOnly ? "other" : "openai";
    const legacyModel =
        metadata?.provider === "openai" &&
        model === metadata.model &&
        !modelOptions.some((option) => option.value === model);
    const dirty = !!metadata && (replaceDeveloper || model !== metadata.model || !!apiKey.trim());
    const providerTab = useRef<HTMLButtonElement>(null);
    const advancedTab = useRef<HTMLButtonElement>(null);
    const providerControl = useRef<HTMLSelectElement>(null);
    const modelControl = useRef<HTMLSelectElement>(null);
    const keyControl = useRef<HTMLInputElement>(null);
    const load = useCallback(() => {
        if (operation.current) return;
        const controller = new AbortController();
        operation.current = controller;
        return request("/api/settings/models", {}, controller)
            .then((body) => {
                if (!isModelMetadata(body)) throw new Error();
                if (operation.current !== controller) return;
                setMetadata(body);
                setModel(body.model);
                setApiKey("");
                setShowKey(false);
                setReplaceDeveloper(false);
                setStatus("idle");
                setTestNotice("");
                setSaveNotice("");
                setErrors({});
                setLoadError("");
            })
            .catch((error: unknown) => {
                if (operation.current === controller)
                    setLoadError(
                        safeSettingsMessage(error instanceof Error ? error.message : undefined),
                    );
            })
            .finally(() => {
                if (operation.current === controller) {
                    operation.current = null;
                    setPending(null);
                }
            });
    }, []);

    useEffect(() => {
        void load();
        return () => {
            operation.current?.abort();
            operation.current = null;
        };
    }, [load]);

    function resetFeedback() {
        setStatus("idle");
        setTestNotice("");
        setErrors({});
        setSaveNotice("");
    }

    function validate() {
        const nextErrors: FieldErrors = {};
        if (!modelOptions.some((option) => option.value === model))
            nextErrors.model = "Select a supported model.";
        if (!apiKey.trim() && (metadata?.credentialSource !== "saved" || replaceDeveloper))
            nextErrors.key = "Enter an API key.";
        setErrors(nextErrors);
        if (nextErrors.model) modelControl.current?.focus();
        else if (nextErrors.key) keyControl.current?.focus();
        return Object.keys(nextErrors).length === 0;
    }

    async function submit(kind: "test" | "save") {
        if (operation.current || !metadata || (kind === "save" && readOnly)) return;
        const effectiveTest = kind === "test" && !dirty;
        if (!effectiveTest && !validate()) return;
        const controller = new AbortController();
        operation.current = controller;
        setPending(kind);
        setSaveNotice("");
        setErrors({});
        if (kind === "test") {
            setStatus("testing");
            setTestNotice("");
        }
        try {
            const body = await request(
                `/api/settings/models${kind === "test" ? "/test" : ""}`,
                {
                    method: kind === "test" ? "POST" : "PUT",
                    ...(effectiveTest
                        ? {}
                        : {
                              headers: { "Content-Type": "application/json" },
                              body: JSON.stringify({ provider: "openai", model, apiKey }),
                          }),
                },
                controller,
            );
            if (operation.current !== controller) return;
            if (kind === "save") {
                if (!isModelMetadata(body)) throw new Error();
                setMetadata(body);
                setModel(body.model);
                setApiKey("");
                setShowKey(false);
                setReplaceDeveloper(false);
                setSaveNotice("Settings saved.");
            } else {
                if (
                    typeof body !== "object" ||
                    body === null ||
                    !("ok" in body) ||
                    typeof body.ok !== "boolean"
                )
                    throw new Error();
                setStatus(body.ok ? "success" : "failure");
                setTestNotice(
                    body.ok
                        ? "Connection successful. This does not save settings."
                        : safeSettingsMessage("error" in body ? body.error : undefined),
                );
            }
        } catch (error) {
            if (operation.current !== controller) return;
            const message = safeSettingsMessage(error instanceof Error ? error.message : undefined);
            if (kind === "test") {
                setStatus("failure");
                setTestNotice(message);
            } else setSaveNotice(message === blankKeyError ? "" : message);
            if (message === blankKeyError) {
                setErrors({ key: message });
                keyControl.current?.focus();
            }
        } finally {
            if (operation.current === controller) {
                operation.current = null;
                setPending(null);
            }
        }
    }

    function save(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        void submit("save");
    }

    function changeTab(tab: "provider" | "advanced") {
        setActiveTab(tab);
    }

    function restoreEffectiveConfiguration() {
        resetFeedback();
        setReplaceDeveloper(false);
        setModel(metadata?.model ?? "default");
        setApiKey("");
        setShowKey(false);
    }

    function tabKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
        if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
        event.preventDefault();
        const next =
            event.key === "Home"
                ? "provider"
                : event.key === "End"
                  ? "advanced"
                  : activeTab === "provider"
                    ? "advanced"
                    : "provider";
        changeTab(next);
        (next === "provider" ? providerTab : advancedTab).current?.focus();
    }

    return (
        <section
            aria-labelledby="model-configuration-heading"
            className="mt-6 w-full max-w-[640px] rounded-[14px] border border-outline bg-surface p-5"
        >
            <h2 id="model-configuration-heading" className="text-[23px] font-medium">
                Model Configuration
            </h2>
            <p className="mt-1.5 text-[15px] text-content-secondary">
                Configure the language model used by LLooM.
            </p>
            <div
                role="tablist"
                aria-label="Model configuration categories"
                className="mt-4 flex gap-6 border-t border-outline pt-4"
            >
                <button
                    ref={providerTab}
                    id="provider-tab"
                    role="tab"
                    type="button"
                    aria-selected={activeTab === "provider"}
                    aria-controls="provider-panel"
                    tabIndex={activeTab === "provider" ? 0 : -1}
                    onKeyDown={tabKeyDown}
                    onClick={() => changeTab("provider")}
                    className={`border-b-2 pb-2 text-base font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary  ${activeTab === "provider" ? "border-primary text-primary" : "border-transparent text-content-secondary"}`}
                >
                    LLM Provider
                </button>
                <button
                    ref={advancedTab}
                    id="advanced-tab"
                    role="tab"
                    type="button"
                    aria-selected={activeTab === "advanced"}
                    aria-controls="advanced-panel"
                    tabIndex={activeTab === "advanced" ? 0 : -1}
                    onKeyDown={tabKeyDown}
                    onClick={() => changeTab("advanced")}
                    className={`border-b-2 pb-2 text-base font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary  ${activeTab === "advanced" ? "border-primary text-primary" : "border-transparent text-content-secondary"}`}
                >
                    Advanced
                </button>
            </div>
            <div
                id="provider-panel"
                role="tabpanel"
                aria-labelledby="provider-tab"
                hidden={activeTab !== "provider"}
                className="pt-4"
            >
                <form noValidate onSubmit={save}>
                    <p role="status" className="mb-3 text-sm text-content-secondary">
                        {pending === "load"
                            ? "Loading settings..."
                            : metadata
                              ? metadata.credentialSource === "saved"
                                  ? "Saved credential configured."
                                  : metadata.credentialSource === "development"
                                    ? "Developer environment configuration active."
                                    : "No credential configured."
                              : ""}
                    </p>
                    {loadError && (
                        <div role="alert" className="mb-3 text-sm text-danger">
                            {loadError}
                            <button
                                type="button"
                                onClick={() => {
                                    setPending("load");
                                    setLoadError("");
                                    void load();
                                }}
                                disabled={busy}
                                className="ml-2 underline"
                            >
                                Retry
                            </button>
                        </div>
                    )}
                    {metadata?.provider === "other" && (
                        <div className="mb-3 break-words text-sm text-content-secondary">
                            <p>
                                Developer configuration: {metadata.model}
                                {metadata.baseUrl ? ` (${metadata.baseUrl})` : ""}. Managed through
                                server environment settings.
                            </p>
                            <button
                                type="button"
                                disabled={busy}
                                className="mt-2 min-h-11 text-primary underline"
                                onClick={() => {
                                    if (replaceDeveloper) restoreEffectiveConfiguration();
                                    else {
                                        resetFeedback();
                                        setReplaceDeveloper(true);
                                        setModel("default");
                                        setApiKey("");
                                        setShowKey(false);
                                    }
                                }}
                            >
                                {replaceDeveloper
                                    ? "Return to effective configuration"
                                    : "Configure OpenAI instead"}
                            </button>
                        </div>
                    )}
                    <fieldset disabled={busy || !metadata || readOnly} className="min-w-0">
                        <div className="space-y-3">
                            <div className={rowClass}>
                                <label
                                    htmlFor="model-provider"
                                    className="text-[15px] font-medium "
                                >
                                    Provider
                                </label>
                                <div className="min-w-0">
                                    <select
                                        ref={providerControl}
                                        id="model-provider"
                                        value={providerId}
                                        disabled
                                        aria-invalid={!!errors.provider}
                                        aria-describedby={
                                            errors.provider ? "provider-error" : undefined
                                        }
                                        className={controlClass}
                                    >
                                        <option value={providerId}>
                                            {readOnly ? "Developer configured provider" : "OpenAI"}
                                        </option>
                                    </select>
                                    {errors.provider && (
                                        <p id="provider-error" className="mt-1 text-sm text-danger">
                                            {errors.provider}
                                        </p>
                                    )}
                                </div>
                            </div>
                            <div className={rowClass}>
                                <label htmlFor="default-model" className="text-[15px] font-medium ">
                                    Default Model
                                </label>
                                <div className="min-w-0">
                                    <select
                                        ref={modelControl}
                                        id="default-model"
                                        value={model}
                                        onChange={(event) => {
                                            resetFeedback();
                                            setModel(event.target.value);
                                        }}
                                        aria-invalid={!!errors.model}
                                        aria-describedby={`model-help${errors.model ? " model-error" : ""}`}
                                        className={controlClass}
                                    >
                                        {readOnly && <option value={model}>{model}</option>}
                                        {legacyModel && (
                                            <option value={model} disabled>
                                                {model} (saved legacy model)
                                            </option>
                                        )}
                                        {modelOptions.map((item) => (
                                            <option key={item.value} value={item.value}>
                                                {item.label}
                                            </option>
                                        ))}
                                    </select>
                                    <p
                                        id="model-help"
                                        className="mt-2 text-xs text-content-secondary"
                                    >
                                        {readOnly
                                            ? "Chat and embedding models are managed through the developer environment configuration."
                                            : "LLooM default uses GPT-4o for synthesis and review, and GPT-4o mini for distillation and scoring. An explicit model applies to all three chat-model stages. Embeddings always use text-embedding-3-large."}
                                    </p>
                                    {legacyModel && (
                                        <p className="mt-2 text-xs text-content-secondary">
                                            This saved model is no longer offered here. It remains
                                            unchanged until you save a supported selection.
                                        </p>
                                    )}
                                    {errors.model && (
                                        <p id="model-error" className="mt-1 text-sm text-danger">
                                            {errors.model}
                                        </p>
                                    )}
                                </div>
                            </div>
                            <div className={rowClass}>
                                <label
                                    htmlFor="settings-api-key"
                                    className="text-[15px] font-medium "
                                >
                                    API Key
                                </label>
                                <div className="min-w-0">
                                    <div className="relative">
                                        <input
                                            ref={keyControl}
                                            id="settings-api-key"
                                            type={showKey ? "text" : "password"}
                                            value={apiKey}
                                            onChange={(event) => {
                                                resetFeedback();
                                                setApiKey(event.target.value);
                                            }}
                                            autoComplete="off"
                                            autoCapitalize="none"
                                            spellCheck={false}
                                            aria-invalid={!!errors.key}
                                            aria-describedby={`settings-key-help${errors.key ? " api-key-error" : ""}`}
                                            className={`${controlClass} pr-12`}
                                        />
                                        <button
                                            type="button"
                                            aria-label={showKey ? "Hide API key" : "Show API key"}
                                            aria-pressed={showKey}
                                            onClick={() => setShowKey((current) => !current)}
                                            className="absolute top-0 right-0 flex h-11 w-11 items-center justify-center rounded-[5px] text-content focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                                        >
                                            {showKey ? (
                                                <EyeOff size={22} aria-hidden="true" />
                                            ) : (
                                                <Eye size={22} aria-hidden="true" />
                                            )}
                                        </button>
                                    </div>
                                    {errors.key && (
                                        <p
                                            id="api-key-error"
                                            role="alert"
                                            className="mt-1 text-sm text-danger"
                                        >
                                            {errors.key}
                                        </p>
                                    )}
                                </div>
                            </div>
                        </div>
                        <p id="settings-key-help" className="mt-3 text-xs text-content-secondary">
                            Leave blank to preserve a previously saved UI key. Environment
                            credentials cannot be saved this way; enter a new key to save them as UI
                            settings. Keys are encrypted at rest for this account and never
                            returned.
                        </p>
                    </fieldset>
                    <div className="mt-3 flex flex-wrap items-center gap-3 border-t border-outline pt-3">
                        <button
                            type="button"
                            onClick={() => void submit("test")}
                            disabled={busy || !metadata}
                            className="min-h-11 rounded-[5px] border border-primary bg-surface px-3 text-base font-medium text-primary hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-wait disabled:opacity-60 "
                        >
                            Test Connection
                        </button>
                        <div
                            role="status"
                            aria-live="polite"
                            aria-atomic="true"
                            className={`min-w-0 flex-1 basis-[200px] text-[15px] font-medium ${status === "success" ? "text-success" : status === "failure" ? "text-danger" : "text-content"}`}
                        >
                            {status === "testing" && (
                                <span className="flex items-center gap-2">
                                    <LoaderCircle
                                        size={20}
                                        aria-hidden="true"
                                        className="shrink-0 animate-spin motion-reduce:animate-none"
                                    />
                                    Testing connection…
                                </span>
                            )}
                            {status === "success" && (
                                <span className="flex items-center gap-2">
                                    <CircleCheck
                                        size={20}
                                        aria-hidden="true"
                                        className="shrink-0"
                                    />
                                    {testNotice}
                                </span>
                            )}
                            {status === "failure" && (
                                <span className="flex items-center gap-2">
                                    <CircleX size={20} aria-hidden="true" className="shrink-0" />
                                    {testNotice}
                                </span>
                            )}
                        </div>
                    </div>
                    <div className="mt-3 flex justify-end border-t border-outline pt-3">
                        <button
                            type="submit"
                            disabled={busy || !metadata || readOnly}
                            className="min-h-11 rounded-[5px] bg-primary px-4 text-base font-medium text-on-primary hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-wait disabled:opacity-60 "
                        >
                            {pending === "save" ? "Saving..." : "Save Settings"}
                        </button>
                    </div>
                    <p
                        role="status"
                        aria-live="polite"
                        className="mt-3 text-sm text-content-secondary empty:mt-0"
                    >
                        {saveNotice || (dirty ? "Unsaved changes." : "")}
                    </p>
                </form>
            </div>
            <div
                id="advanced-panel"
                role="tabpanel"
                aria-labelledby="advanced-tab"
                hidden={activeTab !== "advanced"}
                tabIndex={0}
                className="mt-6 rounded-lg bg-surface-subtle p-4 text-content-secondary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
            >
                <h3 className="font-medium text-content">Advanced settings</h3>
                <p className="mt-2 text-sm">Advanced settings are not implemented yet.</p>
            </div>
        </section>
    );
}
