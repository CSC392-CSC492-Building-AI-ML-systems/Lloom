import type { Metadata } from "next";
import { UserRound } from "lucide-react";
import Header from "@/components/Header";
import SettingsPageContent from "@/components/SettingsPageContent";
import { requireUser } from "@/lib/auth-guard";
import { getModelSettings } from "@/lib/api/settings";
import type { ModelMetadata } from "@/lib/api/settings-contract";
import AccountSettingsForm from "./AccountSettingsForm";

export const metadata: Metadata = { title: "Account Settings | LLooM Web" };

export default async function AccountSettingsPage() {
    const user = await requireUser("/settings/account");
    let modelSettings: ModelMetadata | null = null;
    try {
        modelSettings = await getModelSettings();
    } catch {
        // Account details remain useful when model-settings status is temporarily unavailable.
    }
    return (
        <div className="flex min-h-dvh flex-col">
            <Header showSearch={false} />
            <SettingsPageContent>
                <h1 className="flex items-center gap-2.5 border-b border-content pb-1 text-2xl font-medium">
                    <UserRound size={28} aria-hidden="true" />
                    Account Settings
                </h1>
                <AccountSettingsForm
                    user={user}
                    initialMetadata={modelSettings}
                    initialError={
                        modelSettings ? "" : "Unable to load account settings. Please try again."
                    }
                />
            </SettingsPageContent>
        </div>
    );
}
