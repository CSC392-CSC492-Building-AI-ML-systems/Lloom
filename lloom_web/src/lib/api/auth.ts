import "server-only";
import { ApiError, requestJson } from "./client";

export type CurrentUser = {
    id: string;
    identityProvider: "google" | "development";
    name: string | null;
    email: string | null;
    emailVerified: boolean;
    picture: string | null;
};

export async function getCurrentUser(): Promise<CurrentUser | null> {
    try {
        const value = await requestJson("/auth/me", { cache: "no-store" });
        if (!value || typeof value !== "object" || !("id" in value) || typeof value.id !== "string")
            return null;
        return {
            id: value.id,
            identityProvider:
                "identityProvider" in value && value.identityProvider === "development"
                    ? "development"
                    : "google",
            name: "name" in value && typeof value.name === "string" ? value.name : null,
            email: "email" in value && typeof value.email === "string" ? value.email : null,
            emailVerified: "emailVerified" in value && value.emailVerified === true,
            picture: "picture" in value && typeof value.picture === "string" ? value.picture : null,
        };
    } catch (error) {
        if (error instanceof ApiError && error.status === 401) return null;
        throw error;
    }
}
