"use client";

import { LogOut, Monitor, Moon, Settings, Sun, UserRound, X } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { usePathname, useRouter } from "next/navigation";
import Link from "next/link";
import type { ProfilePresentation } from "./profile.fixtures";
import { useTheme } from "./ThemeProvider";

export default function ProfileMenu({ profile }: { profile: ProfilePresentation }) {
    const [currentProfile, setCurrentProfile] = useState(profile);
    const [openPath, setOpenPath] = useState<string | null>(null);
    const [notice, setNotice] = useState("");
    const [signingOut, setSigningOut] = useState(false);
    const [position, setPosition] = useState({ top: 0, left: 16, width: 340, maxHeight: 0 });
    const trigger = useRef<HTMLButtonElement>(null);
    const popup = useRef<HTMLDivElement>(null);
    const closeButton = useRef<HTMLButtonElement>(null);
    const pathname = usePathname();
    const router = useRouter();
    const id = useId();
    const theme = useTheme();
    const visible = openPath === pathname;
    const loggedIn = currentProfile.status === "logged-in";

    function close(restoreFocus: boolean) {
        setOpenPath(null);
        if (restoreFocus) trigger.current?.focus();
    }

    useLayoutEffect(() => {
        if (!visible) return;
        function reposition() {
            const rect = trigger.current?.getBoundingClientRect();
            if (!rect) return;
            const top = Math.min(rect.bottom + 12, window.innerHeight - 48);
            const viewportWidth = document.documentElement.clientWidth;
            const width = Math.min(340, viewportWidth - 32);
            setPosition({
                top,
                left: Math.max(16, Math.min(rect.right - width, viewportWidth - width - 16)),
                width,
                maxHeight: Math.max(0, window.innerHeight - top - 16),
            });
        }
        reposition();
        closeButton.current?.focus();
        window.addEventListener("resize", reposition);
        window.addEventListener("scroll", reposition, true);
        return () => {
            window.removeEventListener("resize", reposition);
            window.removeEventListener("scroll", reposition, true);
        };
    }, [visible]);

    useEffect(() => {
        let active = true;
        void fetch("/api/auth/me", { cache: "no-store" })
            .then(async (response) => {
                if (!response.ok) return;
                const value: unknown = await response.json();
                if (!value || typeof value !== "object") return;
                const data = value as { name?: unknown; email?: unknown };
                const name =
                    typeof data.name === "string"
                        ? data.name
                        : typeof data.email === "string"
                          ? data.email
                          : "LLooM user";
                const initials =
                    name
                        .split(/[\s@._-]+/)
                        .filter(Boolean)
                        .slice(0, 2)
                        .map((part) => part[0].toUpperCase())
                        .join("") || "U";
                if (active) {
                    setCurrentProfile({
                        status: "logged-in",
                        name,
                        email: typeof data.email === "string" ? data.email : "Google account",
                        initials,
                    });
                }
            })
            .catch(() => undefined);
        return () => {
            active = false;
        };
    }, []);

    useEffect(() => {
        if (!visible) return;
        function isInside(target: EventTarget | null) {
            return (
                target instanceof Node &&
                (popup.current?.contains(target) || trigger.current?.contains(target))
            );
        }
        function onPointer(event: PointerEvent) {
            if (!isInside(event.target)) setOpenPath(null);
        }
        function onFocus(event: FocusEvent) {
            if (!isInside(event.target)) setOpenPath(null);
        }
        function onKey(event: KeyboardEvent) {
            if (event.key === "Escape") {
                event.preventDefault();
                setOpenPath(null);
                trigger.current?.focus();
            }
        }
        document.addEventListener("pointerdown", onPointer);
        document.addEventListener("focusin", onFocus);
        document.addEventListener("keydown", onKey);
        return () => {
            document.removeEventListener("pointerdown", onPointer);
            document.removeEventListener("focusin", onFocus);
            document.removeEventListener("keydown", onKey);
        };
    }, [visible]);

    const actions = loggedIn
        ? [
              { label: "Account Settings", href: "/settings/account", icon: UserRound },
              { label: "API & Model Settings", href: "/settings/models", icon: Settings },
          ]
        : [{ label: "API & Model Settings", href: "/settings/models", icon: Settings }];

    async function signOut() {
        setSigningOut(true);
        setNotice("");
        try {
            const response = await fetch("/api/auth/logout", { method: "POST", cache: "no-store" });
            if (!response.ok) throw new Error("Sign out failed. Please try again.");
            router.push("/login");
        } catch (error) {
            setNotice(
                error instanceof Error ? error.message : "Sign out failed. Please try again.",
            );
            setSigningOut(false);
        }
    }

    return (
        <>
            <button
                ref={trigger}
                type="button"
                aria-label="Profile"
                aria-haspopup="dialog"
                aria-expanded={visible}
                aria-controls={visible ? id : undefined}
                onClick={() => {
                    if (visible) close(true);
                    else {
                        setNotice("");
                        setOpenPath(pathname);
                    }
                }}
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-placeholder-surface text-content transition-colors hover:bg-outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
            >
                {loggedIn ? (
                    <span className="text-sm font-medium">
                        {currentProfile.status === "logged-in" ? currentProfile.initials : ""}
                    </span>
                ) : (
                    <UserRound size={23} aria-hidden="true" />
                )}
            </button>
            {visible &&
                createPortal(
                    <div
                        ref={popup}
                        id={id}
                        role="dialog"
                        aria-modal="false"
                        aria-labelledby={`${id}-title`}
                        style={{
                            top: position.top,
                            left: position.left,
                            width: position.width,
                            maxHeight: position.maxHeight,
                        }}
                        className="fixed z-[100] w-[340px] max-w-[calc(100vw-32px)] overflow-y-auto overscroll-contain rounded-[14px] border border-outline bg-surface text-content shadow-xl"
                    >
                        <div className="relative flex items-center gap-3 bg-page px-4 py-3 pr-12">
                            {loggedIn && (
                                <div
                                    aria-hidden="true"
                                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-content text-lg font-medium text-surface"
                                >
                                    {currentProfile.status === "logged-in"
                                        ? currentProfile.initials
                                        : ""}
                                </div>
                            )}
                            <div className="min-w-0">
                                <h2 id={`${id}-title`} className="text-lg font-medium break-words">
                                    {loggedIn && currentProfile.status === "logged-in"
                                        ? currentProfile.name
                                        : "Not signed in"}
                                </h2>
                                <p className="mt-0.5 text-sm break-words">
                                    {loggedIn && currentProfile.status === "logged-in"
                                        ? currentProfile.email
                                        : "Using LLooM locally"}
                                </p>
                            </div>
                            <button
                                ref={closeButton}
                                type="button"
                                aria-label="Close profile popup"
                                onClick={() => close(true)}
                                className="absolute top-2 right-2 flex h-10 w-10 items-center justify-center rounded-full hover:bg-outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                            >
                                <X size={20} aria-hidden="true" />
                            </button>
                        </div>
                        <div className="px-4 pb-3">
                            <div className="py-2">
                                {actions.map(({ label, href, icon: Icon }) => (
                                    <Link
                                        key={label}
                                        href={href}
                                        onClick={() => close(false)}
                                        className="flex min-h-11 w-full items-center gap-3 rounded-lg py-2 text-left text-base hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                                    >
                                        <Icon size={20} aria-hidden="true" className="shrink-0" />
                                        {label}
                                    </Link>
                                ))}
                                {loggedIn && (
                                    <button
                                        type="button"
                                        disabled={signingOut}
                                        onClick={signOut}
                                        className="flex min-h-11 w-full items-center gap-3 rounded-lg py-2 text-left text-base hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-60"
                                    >
                                        <LogOut size={20} aria-hidden="true" className="shrink-0" />
                                        {signingOut ? "Signing out…" : "Sign out"}
                                    </button>
                                )}
                            </div>
                            <fieldset className="flex min-w-0 flex-wrap items-center justify-between gap-3 border-t border-outline pt-3">
                                <legend className="sr-only">Appearance</legend>
                                <span aria-hidden="true" className="text-base font-medium">
                                    Appearance
                                </span>
                                <div className="min-w-0 flex-1 basis-[164px] max-w-[164px]">
                                    <div className="flex justify-between rounded-full bg-placeholder-surface">
                                        {(
                                            [
                                                { value: "system", label: "System", icon: Monitor },
                                                { value: "light", label: "Light", icon: Sun },
                                                { value: "dark", label: "Dark", icon: Moon },
                                            ] as const
                                        ).map(({ value, label, icon: Icon }) => (
                                            <label
                                                key={value}
                                                className="relative cursor-pointer rounded-full"
                                            >
                                                <input
                                                    type="radio"
                                                    name={`${id}-appearance`}
                                                    value={value}
                                                    checked={theme.preference === value}
                                                    onChange={() => theme.setPreference(value)}
                                                    aria-label={label}
                                                    className="peer sr-only"
                                                />
                                                <span className="flex h-9 w-12 items-center justify-center rounded-full text-content peer-checked:bg-primary peer-checked:text-on-primary peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-primary">
                                                    <Icon size={20} aria-hidden="true" />
                                                </span>
                                            </label>
                                        ))}
                                    </div>
                                    <p className="mt-1 text-center text-sm">
                                        {theme.preference === "system"
                                            ? "System"
                                            : theme.preference === "dark"
                                              ? "Dark"
                                              : "Light"}
                                    </p>
                                </div>
                            </fieldset>
                            <p
                                role="status"
                                aria-live="polite"
                                className="mt-3 text-sm text-content-secondary"
                            >
                                {notice}
                            </p>
                        </div>
                    </div>,
                    document.body,
                )}
        </>
    );
}
