import { performance } from "node:perf_hooks";
import os from "node:os";
import { sourceLoader } from "./load-source.mjs";
const load = sourceLoader(),
    parse = load("lib/api/results-contract.ts").resultsFromApi,
    s = load("lib/results/selectors.ts");
const concepts = Array.from({ length: 20 }, (_, i) => ({
    id: `c${i}`,
    name: `Concept ${i}`,
    description: "",
    inclusionCriteria: "Criteria",
    exampleDocumentIds: [],
}));
const documents = Array.from({ length: 10000 }, (_, i) => ({
    id: String(i),
    text: `Document ${i}: delivery and food.\nMultiline café review.`,
    metadata: { rating: i % 5, source: i % 2 ? "app" : "web" },
}));
const scores = concepts.flatMap((c) =>
    documents.map((d, i) => ({
        conceptId: c.id,
        documentId: d.id,
        score: i % 17 === 0 ? null : i % 3 === 0 ? 1 : 0,
        rationale: "Deterministic test",
        evidence: [],
    })),
);
const raw = {
    projectId: "p",
    runId: "r",
    datasetId: "d",
    textColumn: "text",
    matchThreshold: 1,
    concepts,
    documents,
    scores,
    groupings: [],
};
const timed = (fn) => {
    const a = performance.now();
    const value = fn();
    return { value, ms: performance.now() - a };
};
const validation = timed(() => parse(raw));
if (!validation.value) throw new Error("Invalid benchmark");
const r = validation.value,
    all = { id: "all", label: "All", kind: "all" };
const matrix = timed(() =>
    s.getMatrixCounts(r, s.getConceptCounts(r), [
        all,
        ...Array.from({ length: 5 }, (_, i) => ({
            id: `rating:${i}`,
            label: String(i),
            kind: "numeric",
            columnId: "rating",
            lowerExclusive: i - 1,
            upperInclusive: i,
        })),
    ]),
);
const reads = Array.from(
    { length: 20 },
    () =>
        timed(() =>
            s.selectConceptDocuments(r, "c0", {
                slice: all,
                view: "matches",
                query: "delivery",
                sort: "score",
            }),
        ).ms,
).sort((a, b) => a - b);
console.log(
    JSON.stringify({
        node: process.version,
        platform: os.platform(),
        cpu: os.cpus()[0].model,
        documents: 10000,
        concepts: 20,
        scores: scores.length,
        jsonMiB: Buffer.byteLength(JSON.stringify(raw)) / 1024 / 1024,
        validationAndIndexMs: validation.ms,
        matrixMs: matrix.ms,
        warmFilterSortMedianMs: reads[10],
        warmFilterSortMaxMs: reads.at(-1),
        heapMiB: process.memoryUsage().heapUsed / 1024 / 1024,
    }),
);
