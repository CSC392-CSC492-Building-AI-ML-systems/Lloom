import type { ReactNode } from "react";

export default function SettingsPageContent({ children }: { children: ReactNode }) {
    return (
        <main className="mx-auto w-full max-w-4xl flex-1 space-y-6 px-4 py-6 md:px-10">
            {children}
        </main>
    );
}
