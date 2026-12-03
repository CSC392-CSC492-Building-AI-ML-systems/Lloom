import type { Metadata } from "next";
import ConceptExplorer from "./ConceptExplorer";
export const metadata: Metadata = { title: "Concept Explorer | LLooM Web" };
export default function ResultsPage() {
    return <ConceptExplorer />;
}
