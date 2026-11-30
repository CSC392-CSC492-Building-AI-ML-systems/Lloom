import type { ReactNode } from "react";
import { requireUser } from "@/lib/auth-guard";

export const dynamic = "force-dynamic";

export default async function SettingsLayout({ children }: { children: ReactNode }) {
    await requireUser("/settings/models");
    return children;
}
