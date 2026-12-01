import ProjectSearchProvider from "@/components/ProjectSearchProvider";
import ProjectActions from "@/components/ProjectActions";
import RecentProjects from "@/components/RecentProjects";
import RefreshProjects from "@/components/RefreshProjects";
import { requireUser } from "@/lib/auth-guard";

export const dynamic = "force-dynamic";

export default async function Home() {
    await requireUser("/");
    return (
        <div className="flex min-h-dvh flex-col md:h-dvh md:overflow-hidden">
            <RefreshProjects />
            <ProjectSearchProvider>
                <main className="flex min-h-0 flex-1 flex-col px-4 py-6 md:px-10">
                    <ProjectActions />
                    <RecentProjects />
                </main>
            </ProjectSearchProvider>
        </div>
    );
}
