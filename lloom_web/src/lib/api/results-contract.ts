import type { DatasetSlice, JsonValue, RunResults } from "@/lib/results/types";
import { getResultsIndex } from "@/lib/results/selectors";
const record = (v: unknown): v is Record<string, unknown> =>
    typeof v === "object" && v !== null && !Array.isArray(v);
const strings = (v: unknown): v is string[] =>
    Array.isArray(v) && v.every((x) => typeof x === "string");
const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
function jsonValue(v: unknown): v is JsonValue {
    return (
        v === null ||
        typeof v === "string" ||
        typeof v === "boolean" ||
        finite(v) ||
        (Array.isArray(v) ? v.every(jsonValue) : record(v) && Object.values(v).every(jsonValue))
    );
}
function slice(v: unknown): v is DatasetSlice {
    if (
        !record(v) ||
        typeof v.id !== "string" ||
        typeof v.label !== "string" ||
        typeof v.columnId !== "string"
    )
        return false;
    return (
        v.kind === "missing" ||
        (v.kind === "category" && typeof v.value === "string") ||
        (v.kind === "numeric" &&
            finite(v.lowerExclusive) &&
            finite(v.upperInclusive) &&
            v.lowerExclusive < v.upperInclusive)
    );
}
export function resultsFromApi(value: unknown): RunResults | undefined {
    if (
        !record(value) ||
        !["projectId", "runId", "datasetId", "textColumn"].every(
            (k) => typeof value[k] === "string",
        ) ||
        !finite(value.matchThreshold) ||
        value.matchThreshold < 0 ||
        value.matchThreshold > 1
    )
        return;
    const { concepts, documents, scores, groupings } = value;
    if (
        !Array.isArray(concepts) ||
        !Array.isArray(documents) ||
        !Array.isArray(scores) ||
        !Array.isArray(groupings)
    )
        return;
    if (
        !concepts.every(
            (c) =>
                record(c) &&
                ["id", "name", "description", "inclusionCriteria"].every(
                    (k) => typeof c[k] === "string",
                ) &&
                strings(c.exampleDocumentIds),
        )
    )
        return;
    if (
        !documents.every(
            (d) =>
                record(d) &&
                typeof d.id === "string" &&
                typeof d.text === "string" &&
                record(d.metadata) &&
                Object.values(d.metadata).every(jsonValue),
        )
    )
        return;
    if (
        !scores.every(
            (s) =>
                record(s) &&
                typeof s.conceptId === "string" &&
                typeof s.documentId === "string" &&
                (s.score === null || (finite(s.score) && s.score >= 0 && s.score <= 1)) &&
                typeof s.rationale === "string" &&
                strings(s.evidence),
        )
    )
        return;
    if (
        !groupings.every(
            (g) =>
                record(g) &&
                typeof g.id === "string" &&
                typeof g.label === "string" &&
                Array.isArray(g.slices) &&
                g.slices.every(slice) &&
                new Set(g.slices.map((s) => s.id)).size === g.slices.length &&
                g.slices.every((s) => s.id !== "all"),
        )
    )
        return;
    if (new Set(groupings.map((g) => g.id)).size !== groupings.length) return;
    // Explicit DTO: unexpected backend fields never enter page props.
    const result: RunResults = {
        projectId: value.projectId as string,
        runId: value.runId as string,
        datasetId: value.datasetId as string,
        textColumn: value.textColumn as string,
        matchThreshold: value.matchThreshold,
        concepts: concepts.map((c) => ({
            id: c.id,
            name: c.name,
            description: c.description,
            inclusionCriteria: c.inclusionCriteria,
            exampleDocumentIds: c.exampleDocumentIds,
        })),
        documents: documents.map((d) => ({ id: d.id, text: d.text, metadata: d.metadata })),
        scores: scores.map((s) => ({
            conceptId: s.conceptId,
            documentId: s.documentId,
            score: s.score,
            rationale: s.rationale,
            evidence: s.evidence,
        })),
        groupings: groupings.map((g) => ({
            id: g.id,
            label: g.label,
            slices: g.slices.map((s: DatasetSlice) =>
                s.kind === "numeric"
                    ? {
                          id: s.id,
                          label: s.label,
                          kind: s.kind,
                          columnId: s.columnId,
                          lowerExclusive: s.lowerExclusive,
                          upperInclusive: s.upperInclusive,
                      }
                    : s.kind === "category"
                      ? {
                            id: s.id,
                            label: s.label,
                            kind: s.kind,
                            columnId: s.columnId,
                            value: s.value,
                        }
                      : s.kind === "missing"
                        ? { id: s.id, label: s.label, kind: s.kind, columnId: s.columnId }
                        : s,
            ),
        })),
    };
    try {
        getResultsIndex(result);
    } catch {
        return;
    }
    return result;
}
