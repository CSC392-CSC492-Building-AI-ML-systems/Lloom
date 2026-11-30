import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/api/auth";

export async function requireUser(returnTo = "/") {
    const user = await getCurrentUser();
    if (!user) redirect(`/login?returnTo=${encodeURIComponent(returnTo)}`);
    return user;
}
