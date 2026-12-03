import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const noStore = { "Cache-Control": "no-store, private", "Referrer-Policy": "no-referrer" };
const cookieNames = ["lloom_session", "lloom_csrf", "lloom_oauth_transaction"];
const apiBase = () =>
    (process.env.LLOOM_API_BASE_URL || "http://localhost:8000").replace(/\/+$/, "");
const publicOrigin = (request: Request) =>
    process.env.APP_ORIGIN?.replace(/\/+$/, "") || new URL(request.url).origin;

function forwardedCookies(request: Request): string {
    const cookieHeader = request.headers.get("cookie") || "";
    const wanted = new Set(cookieNames);
    return cookieHeader
        .split(";")
        .map((part) => part.trim())
        .filter((part) => wanted.has(part.split("=", 1)[0]))
        .join("; ");
}

function copyCookies(source: Response, target: NextResponse) {
    for (const value of source.headers.getSetCookie()) target.headers.append("Set-Cookie", value);
}

async function proxy(request: Request, context: { params: Promise<{ authPath: string[] }> }) {
    const { authPath } = await context.params;
    if (!authPath?.length)
        return NextResponse.json({ detail: "Not found." }, { status: 404, headers: noStore });

    const incoming = new URL(request.url);
    const path = authPath.join("/");
    const target = new URL(`/auth/${path}`, apiBase());
    target.search = incoming.search;
    const headers = new Headers();
    const cookie = forwardedCookies(request);
    if (cookie) headers.set("Cookie", cookie);
    const expectedOrigin = publicOrigin(request);
    const origin = request.headers.get("origin");
    if (!origin && request.method !== "GET" && request.method !== "HEAD") {
        return NextResponse.json(
            { detail: "Request verification failed." },
            { status: 403, headers: noStore },
        );
    }
    if (
        origin &&
        origin !== expectedOrigin &&
        request.method !== "GET" &&
        request.method !== "HEAD"
    ) {
        return NextResponse.json(
            { detail: "Request verification failed." },
            { status: 403, headers: noStore },
        );
    }
    headers.set("Origin", origin || expectedOrigin);
    if (request.headers.has("content-type"))
        headers.set("Content-Type", request.headers.get("content-type")!);
    let body: ArrayBuffer | undefined;
    if (request.method !== "GET" && request.method !== "HEAD") body = await request.arrayBuffer();

    let upstream: Response;
    try {
        upstream = await fetch(target, {
            method: request.method,
            headers,
            body,
            cache: "no-store",
            redirect: "manual",
        });
    } catch {
        return NextResponse.json(
            { detail: "Unable to reach the authentication service." },
            { status: 502, headers: noStore },
        );
    }

    if (path === "google/start") {
        const location = upstream.headers.get("location");
        if (upstream.status >= 300 && upstream.status < 400 && location) {
            try {
                if (new URL(location).origin !== "https://accounts.google.com")
                    throw new Error("unexpected auth host");
            } catch {
                return NextResponse.json(
                    { detail: "Google sign-in could not be started." },
                    { status: 502, headers: noStore },
                );
            }
            const response = NextResponse.redirect(location, 302);
            copyCookies(upstream, response);
            response.headers.set("Cache-Control", noStore["Cache-Control"]);
            response.headers.set("Referrer-Policy", noStore["Referrer-Policy"]);
            return response;
        }
    }

    if (path === "google/callback") {
        const response = NextResponse.redirect(
            new URL("/login?error=signin_failed", publicOrigin(request)),
            303,
        );
        copyCookies(upstream, response);
        if (upstream.ok) {
            try {
                const result = (await upstream.json()) as { returnTo?: unknown };
                const returnTo = typeof result.returnTo === "string" ? result.returnTo : "/";
                if (
                    returnTo.startsWith("/") &&
                    !returnTo.startsWith("//") &&
                    !returnTo.includes("\\")
                ) {
                    response.headers.set(
                        "Location",
                        new URL(returnTo, publicOrigin(request)).toString(),
                    );
                }
            } catch {
                /* Keep the safe login failure redirect. */
            }
        }
        response.headers.set("Cache-Control", noStore["Cache-Control"]);
        response.headers.set("Referrer-Policy", noStore["Referrer-Policy"]);
        return response;
    }

    const response = new NextResponse(upstream.body, { status: upstream.status, headers: noStore });
    copyCookies(upstream, response);
    if (upstream.headers.has("content-type"))
        response.headers.set("Content-Type", upstream.headers.get("content-type")!);
    return response;
}

export const GET = proxy;
export const POST = proxy;
export const DELETE = proxy;
