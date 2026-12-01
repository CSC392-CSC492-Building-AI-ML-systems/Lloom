import { Plus } from "lucide-react";
import Link from "next/link";

export default function ProjectActions() {
    return (
        <section
            aria-label="Project actions"
            className="grid grid-cols-2 gap-3 md:flex md:flex-wrap md:gap-5"
        >
            <Link
                href="/projects/new"
                className="col-span-2 flex h-10 w-full items-center justify-center gap-3 rounded-full bg-primary px-4 text-base font-medium text-on-primary hover:opacity-90 md:w-auto md:min-w-[200px] md:justify-start md:px-5"
            >
                <Plus size={24} aria-hidden="true" />
                New project
            </Link>
        </section>
    );
}
