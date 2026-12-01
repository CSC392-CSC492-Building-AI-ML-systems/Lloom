"use client";

import { useRef, useState } from "react";
import { CircleHelp, X } from "lucide-react";
import SearchIcon from "@/components/icons/SearchIcon";
import ProfileMenu from "@/components/ProfileMenu";
import HelpDialog from "@/components/HelpDialog";

type Props = {
    showSearch: boolean;
    searchQuery: string;
    onSearchChange?: (query: string) => void;
    mobileSearchOpen: boolean;
    onMobileSearchToggle?: () => void;
};

export default function HeaderControls({
    showSearch,
    searchQuery,
    onSearchChange,
    mobileSearchOpen,
    onMobileSearchToggle,
}: Props) {
    const [helpOpen, setHelpOpen] = useState(false);
    const helpTrigger = useRef<HTMLButtonElement>(null);
    return (
        <>
            {showSearch && (
                <div className="hidden h-12 min-w-0 items-center gap-3 rounded-full bg-page px-5 lg:flex">
                    <SearchIcon className="shrink-0 text-content" aria-hidden="true" />
                    <input
                        type="search"
                        placeholder="Search projects"
                        aria-label="Search projects"
                        value={searchQuery}
                        onChange={(event) => onSearchChange?.(event.target.value)}
                        className="min-w-0 w-full bg-transparent text-base text-content outline-none placeholder:text-content-placeholder"
                    />
                    {searchQuery && (
                        <button
                            type="button"
                            aria-label="Clear project search"
                            onClick={() => onSearchChange?.("")}
                            className="rounded-full p-1 text-content-secondary hover:bg-outline focus-visible:outline-2 focus-visible:outline-primary"
                        >
                            <X size={18} aria-hidden="true" />
                        </button>
                    )}
                </div>
            )}
            <nav
                aria-label="Header actions"
                className="flex shrink-0 items-center justify-end gap-3 lg:gap-8"
            >
                {showSearch && (
                    <button
                        type="button"
                        aria-label="Search projects"
                        aria-expanded={mobileSearchOpen}
                        onClick={onMobileSearchToggle}
                        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-page text-content transition-colors duration-150 hover:bg-outline lg:hidden"
                    >
                        {mobileSearchOpen ? (
                            <X size={22} aria-hidden="true" />
                        ) : (
                            <SearchIcon className="h-7 w-7" aria-hidden="true" />
                        )}
                    </button>
                )}
                <button
                    ref={helpTrigger}
                    type="button"
                    aria-label="Help"
                    onClick={() => setHelpOpen(true)}
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-content transition-colors duration-150 hover:bg-outline focus-visible:outline-2 focus-visible:outline-primary"
                >
                    <CircleHelp size={28} strokeWidth={2} aria-hidden="true" />
                </button>
                <ProfileMenu profile={{ status: "logged-out" }} />
            </nav>
            {showSearch && mobileSearchOpen && (
                <div className="flex h-11 basis-full items-center gap-3 rounded-full bg-page px-4 lg:hidden">
                    <SearchIcon className="shrink-0 text-content" aria-hidden="true" />
                    <input
                        type="search"
                        autoFocus
                        value={searchQuery}
                        onChange={(event) => onSearchChange?.(event.target.value)}
                        placeholder="Search projects"
                        aria-label="Search projects"
                        className="min-w-0 w-full bg-transparent text-base text-content outline-none placeholder:text-content-placeholder"
                    />
                    {searchQuery && (
                        <button
                            type="button"
                            aria-label="Clear project search"
                            onClick={() => onSearchChange?.("")}
                            className="rounded-full p-1 text-content-secondary hover:bg-outline focus-visible:outline-2 focus-visible:outline-primary"
                        >
                            <X size={18} aria-hidden="true" />
                        </button>
                    )}
                </div>
            )}
            {helpOpen && (
                <HelpDialog onClose={() => setHelpOpen(false)} returnFocusRef={helpTrigger} />
            )}
        </>
    );
}
