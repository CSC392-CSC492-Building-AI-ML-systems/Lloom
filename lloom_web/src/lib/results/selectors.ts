import type { ConceptCounts, ConceptScore, DatasetSlice, JsonValue, RunResults } from "./types";

export function formatMetadata(value: JsonValue | undefined): string {
    if (value == null) return "Unavailable";
    return typeof value === "object" ? JSON.stringify(value) : String(value);
}
export function documentInSlice(document: RunResults["documents"][number], slice: DatasetSlice) {
    if (slice.kind === "all") return true;
    const value = document.metadata[slice.columnId];
    if (slice.kind === "missing") return value == null;
    if (slice.kind === "category") return value === slice.value;
    return (
        typeof value === "number" && value > slice.lowerExclusive && value <= slice.upperInclusive
    );
}

// Weak keys retain no collection after its results view unmounts. Indexes reference
// original records rather than copying document text or score payloads.
const idOrder = new Intl.Collator("en", { numeric: true });
const indexes = new WeakMap<RunResults, ReturnType<typeof buildIndex>>();
function buildIndex(results: RunResults) {
    const documents = new Map(results.documents.map((d) => [d.id, d]));
    const concepts = new Map(results.concepts.map((c) => [c.id, c]));
    if (documents.size !== results.documents.length || concepts.size !== results.concepts.length)
        throw new Error("Ambiguous result identifiers");
    const scores = new Map<string, Map<string, ConceptScore>>();
    const matched = new Map(results.concepts.map((c) => [c.id, new Set<string>()]));
    const scoredCount = new Map(results.concepts.map((c) => [c.id, 0]));
    const documentScored = new Map<string, number>();
    const anyMatch = new Set<string>();
    for (const record of results.scores) {
        if (!concepts.has(record.conceptId) || !documents.has(record.documentId))
            throw new Error("Invalid score reference");
        let byDocument = scores.get(record.conceptId);
        if (!byDocument) {
            byDocument = new Map();
            scores.set(record.conceptId, byDocument);
        }
        if (byDocument.has(record.documentId)) throw new Error("Ambiguous result scores");
        byDocument.set(record.documentId, record);
        if (record.score === null) continue;
        scoredCount.set(record.conceptId, (scoredCount.get(record.conceptId) ?? 0) + 1);
        documentScored.set(record.documentId, (documentScored.get(record.documentId) ?? 0) + 1);
        if (record.score >= results.matchThreshold) {
            matched.get(record.conceptId)?.add(record.documentId);
            anyMatch.add(record.documentId);
        }
    }
    const counts: ConceptCounts[] = results.concepts.map((c) => ({
        id: c.id,
        name: c.name,
        kind: "concept",
        documentIds: [...(matched.get(c.id) ?? [])],
        scoredCount: scoredCount.get(c.id) ?? 0,
    }));
    counts.push({
        id: "outlier",
        name: "Outlier",
        kind: "outlier",
        documentIds: results.concepts.length
            ? results.documents
                  .filter((d) => !anyMatch.has(d.id) && documentScored.get(d.id) === concepts.size)
                  .map((d) => d.id)
            : [],
    });
    const searchText = new Map(
        results.documents.map((d) => [d.id, `${d.id}\n${d.text}`.toLocaleLowerCase("en-US")]),
    );
    return {
        documents,
        concepts,
        scores,
        counts,
        searchText,
        sliceDocuments: new Map<DatasetSlice, Set<string>>(),
    };
}
export function getResultsIndex(results: RunResults) {
    let index = indexes.get(results);
    if (!index) {
        index = buildIndex(results);
        indexes.set(results, index);
    }
    return index;
}
export const getConceptCounts = (results: RunResults) => getResultsIndex(results).counts;
// Scores the run expected (every concept x every document) that have no known value:
// a failed LLM call (null) or a missing record. Matches the backend's F6 failed share.
export function unavailableScores(results: RunResults) {
    const expected = results.concepts.length * results.documents.length;
    const known = results.scores.filter((s) => s.score !== null).length;
    return { unavailable: expected - known, expected };
}
export function sliceDocumentIds(results: RunResults, slice: DatasetSlice) {
    const index = getResultsIndex(results);
    let ids = index.sliceDocuments.get(slice);
    if (!ids) {
        ids = new Set(results.documents.filter((d) => documentInSlice(d, slice)).map((d) => d.id));
        index.sliceDocuments.set(slice, ids);
    }
    return ids;
}
export function getMatrixCounts(
    results: RunResults,
    rows: ConceptCounts[],
    slices: DatasetSlice[],
) {
    const memberships = slices.map((slice) => sliceDocumentIds(results, slice));
    return rows.map((row) =>
        memberships.map((ids) => row.documentIds.reduce((n, id) => n + Number(ids.has(id)), 0)),
    );
}
export function selectConceptDocuments(
    results: RunResults,
    conceptId: string,
    options: {
        slice: DatasetSlice;
        view: "matches" | "non-matches" | "unscored";
        query: string;
        sort: "id" | "score";
    },
) {
    const index = getResultsIndex(results);
    const records = index.scores.get(conceptId);
    const ids = sliceDocumentIds(results, options.slice);
    const query = options.query.trim().toLocaleLowerCase("en-US");
    const rows: { document: RunResults["documents"][number]; record: ConceptScore | undefined }[] =
        [];
    let missing = 0;
    for (const document of results.documents) {
        if (!ids.has(document.id) || (query && !index.searchText.get(document.id)?.includes(query)))
            continue;
        const record = records?.get(document.id);
        const unknown = record?.score == null;
        if (unknown) missing++;
        const view = unknown
            ? "unscored"
            : record?.score != null && record.score >= results.matchThreshold
              ? "matches"
              : "non-matches";
        if (view === options.view) rows.push({ document, record });
    }
    rows.sort(
        (a, b) =>
            (options.sort === "score" ? (b.record?.score ?? -1) - (a.record?.score ?? -1) : 0) ||
            idOrder.compare(a.document.id, b.document.id),
    );
    return { rows, missing };
}

export function groupingProblem(results: RunResults, id: string) {
    const grouping = results.groupings.find((g) => g.id === id);
    if (!grouping) return "";
    if (id === "all")
        return "This grouping conflicts with All Documents and is unsupported. Choose another grouping.";
    for (const slice of grouping.slices) {
        if (
            slice.kind === "numeric" &&
            results.documents.some((d) => typeof d.metadata[slice.columnId] === "boolean")
        )
            return "This grouping is unsupported: the backend supplied numeric ranges for boolean values. Choose All Documents or another grouping.";
        if (
            slice.kind === "missing" &&
            !results.documents.some((d) => d.metadata[slice.columnId] == null)
        )
            return "This grouping is unavailable: the backend supplied a Missing slice without missing values. Choose All Documents or another grouping.";
    }
    return "";
}
