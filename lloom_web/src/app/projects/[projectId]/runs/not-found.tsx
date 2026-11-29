import Link from "next/link";
export default function RunNotFound() {
    return (
        <main className="p-6">
            <h1 className="text-2xl font-medium">Run or project not found</h1>
            <p className="mt-3">This run is unavailable for the requested project.</p>
            <Link href="/" className="mt-4 inline-block min-h-11 text-primary underline">
                Projects
            </Link>
        </main>
    );
}
