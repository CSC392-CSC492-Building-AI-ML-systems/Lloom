"use client";
export default function ReloadResults({ message }: { message: string }) {
    return (
        <div>
            <p role="alert">{message}</p>
            <button
                type="button"
                onClick={() => window.location.reload()}
                className="mt-4 min-h-11 text-primary underline"
            >
                Reload results
            </button>
        </div>
    );
}
