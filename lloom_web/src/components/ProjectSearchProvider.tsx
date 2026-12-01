"use client";

import { createContext, useContext, useState } from "react";
import type { ReactNode } from "react";
import Header from "./Header";

type ProjectSearch = {
    query: string;
    setQuery: (query: string) => void;
    mobileOpen: boolean;
    setMobileOpen: (open: boolean) => void;
};
const Context = createContext<ProjectSearch | null>(null);

export function useProjectSearch() {
    return useContext(Context);
}

export default function ProjectSearchProvider({ children }: { children: ReactNode }) {
    const [query, setQuery] = useState("");
    const [mobileOpen, setMobileOpen] = useState(false);
    return (
        <Context value={{ query, setQuery, mobileOpen, setMobileOpen }}>
            <Header
                showSearch
                searchQuery={query}
                onSearchChange={setQuery}
                mobileSearchOpen={mobileOpen}
                onMobileSearchToggle={() => setMobileOpen((open) => !open)}
            />
            {children}
        </Context>
    );
}
