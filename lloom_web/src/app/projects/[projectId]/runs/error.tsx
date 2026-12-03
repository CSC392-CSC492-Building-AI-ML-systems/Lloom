"use client";
import Link from "next/link";
export default function RunError({ retry }: { retry: () => void }) {
    return (
        <main className="p-6">
            <h1 className="text-2xl font-medium">Unable to load run data</h1>
            <p className="mt-3">Check that the backend is running, then try again.</p>
            <button onClick={retry} className="mt-4 min-h-11 text-primary underline">
                Try again
            </button>
            <Link href="/" className="ml-4 text-primary underline">
                Projects
            </Link>
        </main>
    );
}
