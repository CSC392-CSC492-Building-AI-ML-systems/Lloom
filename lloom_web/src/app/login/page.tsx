import Image from "next/image";
import LoginForm from "./LoginForm";

export const dynamic = "force-dynamic";

export default async function LoginPage({
    searchParams,
}: {
    searchParams: Promise<{ returnTo?: string; error?: string; account_deleted?: string }>;
}) {
    const query = await searchParams;
    const returnTo = query.returnTo || "/";
    const error =
        query.account_deleted === "1"
            ? "Your LLooM account and its application data were deleted. You can sign in again to start with a fresh account."
            : query.error === "signin_failed"
              ? "Google sign-in could not be completed. Please try again."
              : query.error === "session_expired"
                ? "Your session expired. Sign in again to continue."
                : "";
    const showDevelopmentSignIn =
        process.env.APP_ENV === "development" && process.env.LLM_DEV_AUTH_BYPASS === "true";
    return (
        <main className="flex min-h-dvh items-center justify-center bg-page px-4 py-12 text-content">
            <section className="w-full max-w-md rounded-2xl border border-outline bg-surface p-8 shadow-sm">
                <div className="mb-8 flex justify-center">
                    <Image
                        src="/lloom-logo.svg"
                        alt="LLooM Web"
                        width={225}
                        height={44}
                        priority
                        className="logo-light h-auto w-[190px]"
                    />
                    <Image
                        src="/lloom-logo-dark.svg"
                        alt=""
                        aria-hidden="true"
                        width={225}
                        height={44}
                        priority
                        className="logo-dark h-auto w-[190px]"
                    />
                </div>
                <h1 className="text-center text-2xl font-medium">Sign in to LLooM</h1>
                <p className="mt-2 text-center text-content-secondary">
                    Continue with your Google account to access your projects.
                </p>
                <LoginForm
                    returnTo={returnTo}
                    initialError={error}
                    showDevelopmentSignIn={showDevelopmentSignIn}
                />
            </section>
        </main>
    );
}
