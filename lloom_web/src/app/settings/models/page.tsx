import type { Metadata } from "next";
import { Settings } from "lucide-react";
import Header from "@/components/Header";
import SettingsPageContent from "@/components/SettingsPageContent";
import ModelSettingsForm from "./ModelSettingsForm";

export const metadata: Metadata = { title: "API & Model Settings | LLooM Web" };

export default function ModelSettingsPage() {
    return (
        <div className="flex min-h-dvh flex-col">
            <Header showSearch={false} />
            <SettingsPageContent>
                <h1 className="flex items-center gap-2.5 border-b border-content pb-1 text-2xl font-medium">
                    <Settings size={28} aria-hidden="true" />
                    API &amp; Model Settings
                </h1>
                <ModelSettingsForm />
            </SettingsPageContent>
        </div>
    );
}
