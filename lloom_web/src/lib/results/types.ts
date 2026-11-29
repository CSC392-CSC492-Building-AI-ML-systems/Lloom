export type JsonValue =
    string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };
// Source-independent result data. Provenance describes fixtures only.
export type AgreementScore = 0 | 0.25 | 0.5 | 0.75 | 1;
export type ResultConcept = {
    id: string;
    name: string;
    description: string;
    inclusionCriteria: string;
    exampleDocumentIds: string[];
};
export type ResultDocument = {
    id: string;
    text: string;
    metadata: Record<string, JsonValue>;
};
export type ConceptScore = {
    conceptId: string;
    documentId: string;
    score: number | null;
    rationale: string;
    evidence: string[];
};
export type DatasetSlice =
    | { id: string; label: string; kind: "all" }
    | {
          id: string;
          label: string;
          kind: "numeric";
          columnId: string;
          lowerExclusive: number;
          upperInclusive: number;
      }
    | { id: string; label: string; kind: "category"; columnId: string; value: string }
    | { id: string; label: string; kind: "missing"; columnId: string };
export type ResultGrouping = {
    id: string;
    label: string;
    provenance?: "synthetic" | "dataset-fixture";
    slices: DatasetSlice[];
};
export type RunResults = {
    projectId: string;
    runId: string;
    datasetId: string;
    textColumn: string;
    provenance?: "illustrative-fixture";
    matchThreshold: number;
    concepts: ResultConcept[];
    documents: ResultDocument[];
    scores: ConceptScore[];
    groupings: ResultGrouping[];
};
export type ConceptCounts = {
    id: string;
    name: string;
    kind: "concept" | "outlier";
    documentIds: string[];
    scoredCount?: number;
};
export const allDocumentsSlice: DatasetSlice = { id: "all", label: "All", kind: "all" };
