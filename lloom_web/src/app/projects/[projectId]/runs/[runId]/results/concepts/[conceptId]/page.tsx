import type { Metadata } from "next";
import ConceptDetails from "./ConceptDetails";
export const metadata: Metadata = { title: "Concept Details | LLooM Web" };
export default async function ConceptPage({ params }: { params: Promise<{ conceptId: string }> }) {
    return <ConceptDetails conceptId={(await params).conceptId} />;
}
