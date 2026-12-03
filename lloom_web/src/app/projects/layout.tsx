import type { ReactNode } from "react";
import { requireUser } from "@/lib/auth-guard";

export const dynamic = "force-dynamic";

export default async function ProjectsLayout({ children }: { children: ReactNode }) {
    // The projects dashboard is the root route; /projects itself does not exist.
    await requireUser("/");
    return children;
}
