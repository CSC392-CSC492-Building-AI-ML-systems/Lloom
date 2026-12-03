import Image from "next/image";
import Link from "next/link";
import HeaderControls from "./HeaderControls";

type HeaderProps = {
    showSearch?: boolean;
    searchQuery?: string;
    onSearchChange?: (query: string) => void;
    mobileSearchOpen?: boolean;
    onMobileSearchToggle?: () => void;
};

export default function Header({
    showSearch = false,
    searchQuery = "",
    onSearchChange,
    mobileSearchOpen = false,
    onMobileSearchToggle,
}: HeaderProps) {
    return (
        <header
            className={`sticky top-0 z-50 flex shrink-0 flex-wrap items-center justify-between gap-3 bg-surface px-4 py-3 lg:h-[92px] lg:flex-nowrap lg:gap-4 lg:px-10 ${showSearch ? "lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,644px)_minmax(0,1fr)]" : "min-h-[72px]"}`}
        >
            <Link
                href="/"
                aria-label="LLooM Web home"
                className="flex min-w-0 shrink-0 items-center rounded focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary lg:shrink"
            >
                <Image
                    src="/lloom-logo.svg"
                    alt="LLooM Web"
                    width={225}
                    height={44}
                    className="logo-light h-auto w-[140px] sm:w-[180px] lg:w-[225px]"
                    preload
                />
                <Image
                    src="/lloom-logo-dark.svg"
                    alt="LLooM Web"
                    width={225}
                    height={44}
                    className="logo-dark h-auto w-[140px] sm:w-[180px] lg:w-[225px]"
                />
            </Link>
            <HeaderControls
                showSearch={showSearch}
                searchQuery={searchQuery}
                onSearchChange={onSearchChange}
                mobileSearchOpen={mobileSearchOpen}
                onMobileSearchToggle={onMobileSearchToggle}
            />
        </header>
    );
}
