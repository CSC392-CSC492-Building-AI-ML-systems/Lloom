"use client";

import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";

export default function SessionExpiryGuard() {
    const router = useRouter();
    const pathname = usePathname();

    useEffect(() => {
        if (pathname === "/login") return;
        let active = true;
        const check = async () => {
            try {
                const response = await fetch("/api/auth/me", { cache: "no-store" });
                if (active && response.status === 401) {
                    router.replace(
                        `/login?error=session_expired&returnTo=${encodeURIComponent(pathname || "/")}`,
                    );
                }
            } catch {
                // A transient network failure does not invalidate a session.
            }
        };
        void check();
        const timer = window.setInterval(() => void check(), 60_000);
        window.addEventListener("focus", check);
        return () => {
            active = false;
            window.clearInterval(timer);
            window.removeEventListener("focus", check);
        };
    }, [pathname, router]);

    return null;
}
