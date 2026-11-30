import test from "node:test";
import assert from "node:assert/strict";
import { sourceLoader } from "./load-source.mjs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
const configuration = {
    datasetId: "d",
    textColumn: "text",
    documentIdColumn: "",
    targetConcepts: "3",
    seedPhrase: "",
    synthesisRounds: 1,
    automaticReview: true,
};
const run = {
    id: "r",
    projectId: "p",
    datasetId: "d",
    name: "Run",
    created: "2026-11-29T00:00:00Z",
    status: "Completed",
    configuration,
    estimatedCost: 0,
    actualCost: null,
    model: null,
    latestJob: null,
};
const result = () => ({
    projectId: "p",
    runId: "r",
    datasetId: "d",
    textColumn: "text",
    matchThreshold: 1,
    concepts: ["a", "b", "c"].map((id) => ({
        id,
        name: id,
        description: "",
        inclusionCriteria: "",
        exampleDocumentIds: [],
    })),
    documents: ["doc / café", "0", "", "four"].map((id, i) => ({
        id,
        text: `Line\n${i}<script>`,
        metadata: { n: i, empty: "", flag: false, nested: { array: [null, 0, false] } },
    })),
    scores: [
        { conceptId: "a", documentId: "doc / café", score: 1, rationale: "", evidence: [] },
        { conceptId: "b", documentId: "doc / café", score: 1, rationale: "", evidence: [] },
        ...["a", "b", "c"].map((conceptId) => ({
            conceptId,
            documentId: "0",
            score: 0,
            rationale: "",
            evidence: [],
        })),
        {
            conceptId: "a",
            documentId: "",
            score: null,
            rationale: "Failed",
            evidence: ["supplied"],
        },
    ],
    groupings: [],
});
test("results accept missing provenance, opaque IDs, structured metadata, zeros and nulls", () => {
    const r = sourceLoader()("lib/api/results-contract.ts").resultsFromApi(result());
    assert.ok(r);
    assert.equal(r.scores[2].score, 0);
    assert.equal(r.documents[2].id, "");
    assert.equal(r.documents[0].metadata.flag, false);
    assert.equal(r.provenance, undefined);
});
test("ambiguous identifiers and malformed score references are rejected without overwrite", () => {
    const parse = sourceLoader()("lib/api/results-contract.ts").resultsFromApi;
    for (const key of ["documents", "concepts", "scores"]) {
        const r = result();
        r[key].push(r[key][0]);
        assert.equal(parse(r), undefined);
    }
    for (const change of [
        { documentId: "unknown" },
        { conceptId: "unknown" },
        { score: NaN },
        { score: -1 },
    ]) {
        const r = result();
        Object.assign(r.scores[0], change);
        assert.equal(parse(r), undefined);
    }
});
test("matches, nonmatches and unscored partition documents; overlap and conservative Outlier", () => {
    const load = sourceLoader(),
        s = load("lib/results/selectors.ts"),
        r = result(),
        all = { id: "all", kind: "all", label: "All" };
    const counts = s.getConceptCounts(r);
    assert.equal(counts[0].documentIds.length, 1);
    assert.equal(counts[1].documentIds.length, 1);
    assert.equal(counts[2].scoredCount, 1);
    assert.deepEqual([...counts[3].documentIds], ["0"]);
    const select = (view) =>
        s.selectConceptDocuments(r, "a", { slice: all, view, query: "", sort: "score" });
    assert.equal(select("matches").rows.length, 1);
    assert.equal(select("non-matches").rows.length, 1);
    assert.equal(select("unscored").rows.length, 2);
    assert.equal(
        select("unscored").rows.find((x) => x.document.id === "").record.rationale,
        "Failed",
    );
    assert.equal(select("unscored").rows.find((x) => x.document.id === "four").record, undefined);
    r.matchThreshold = 0;
    assert.equal(select("matches").rows.length, 2);
    const empty = { ...result(), concepts: [], scores: [] };
    assert.equal(s.getConceptCounts(empty)[0].documentIds.length, 0);
});
test("unavailable scores count failed (null) and missing records against every concept x document", () => {
    const s = sourceLoader()("lib/results/selectors.ts");
    // 3 concepts x 4 documents = 12 expected; 5 known scores, 1 null and 6 with no record
    assert.deepEqual({ ...s.unavailableScores(result()) }, { unavailable: 7, expected: 12 });
    const complete = result();
    complete.concepts = complete.concepts.slice(0, 1);
    complete.documents = complete.documents.slice(0, 1);
    complete.scores = complete.scores.slice(0, 1);
    assert.deepEqual({ ...s.unavailableScores(complete) }, { unavailable: 0, expected: 1 });
});
test("slices preserve zero, boundaries and missing values; unsupported grouping stays isolated", () => {
    const s = sourceLoader()("lib/results/selectors.ts"),
        r = result();
    const numeric = {
        id: "n:zero",
        label: "zero",
        kind: "numeric",
        columnId: "n",
        lowerExclusive: -1,
        upperInclusive: 0,
    };
    assert.equal(s.documentInSlice(r.documents[0], numeric), true);
    assert.equal(s.documentInSlice(r.documents[1], numeric), false);
    assert.equal(s.getMatrixCounts(r, s.getConceptCounts(r), [numeric])[0][0], 1);
    r.groupings = [{ id: "flag", label: "flag", slices: [{ ...numeric, columnId: "flag" }] }];
    assert.match(s.groupingProblem(r, "flag"), /boolean/);
    assert.equal(s.formatMetadata(false), "false");
    assert.equal(s.formatMetadata(0), "0");
    assert.equal(s.formatMetadata(""), "");
    assert.equal(s.formatMetadata({ x: [null, 0] }), ' {"x":[null,0]}'.trim());
});
test("search and sort preserve missing records and filtering never changes source data", () => {
    const s = sourceLoader()("lib/results/selectors.ts"),
        r = result();
    const rows = s.selectConceptDocuments(r, "a", {
        slice: { id: "all", label: "All", kind: "all" },
        view: "matches",
        query: "CAFÉ",
        sort: "id",
    }).rows;
    assert.equal(rows.length, 1);
    assert.equal(r.scores.length, 6);
});
test("Document Details safely renders structured metadata, multiline text and supplied evidence", () => {
    const load = sourceLoader(),
        Component = load(
            "app/projects/[projectId]/runs/[runId]/results/concepts/[conceptId]/DocumentDetails.tsx",
        ).default;
    const r = result();
    r.documents[0].text = "<script>evil</script>\nOriginal text";
    r.scores[0].rationale = "<img src=x> rationale";
    r.scores[0].evidence = ["repeat", "repeat", "overlap", "not in text"];
    const html = renderToStaticMarkup(
        createElement(Component, {
            results: r,
            concept: r.concepts[0],
            documentValues: [r.documents[0].id],
            runName: "Run",
            datasetName: "Dataset",
            source: "backend",
            onClose: () => {},
        }),
    );
    assert.doesNotMatch(html, /<script>|<img /);
    assert.match(html, /&lt;script&gt;evil/);
    assert.match(html, /Original text/);
    assert.match(html, /false/);
    assert.match(html, /array/);
    assert.match(html, /not in text/);
});
test("query validation accepts Unscored and rejects duplicate filters without fetching", () => {
    const { readResultQuery } = sourceLoader()(
        "app/projects/[projectId]/runs/[runId]/results/results-navigation.ts",
    );
    assert.equal(
        readResultQuery(new URLSearchParams("view=unscored&groupBy=all"), result()).view,
        "unscored",
    );
    assert.match(
        readResultQuery(new URLSearchParams("page=1&page=2"), result()).error,
        /more than once/,
    );
});
const context = { params: Promise.resolve({ projectId: "p", runId: "r" }) };
test("exports stream exact bytes and attachment headers after owned Completed check", async (t) => {
    const calls = [];
    t.mock.method(globalThis, "fetch", async (url, init) => {
        calls.push({ url, init });
        return calls.length === 1
            ? Response.json(run)
            : new Response("concept,criteria\ncafé,test\n", {
                  headers: {
                      "content-type": "text/csv; charset=utf-8",
                      "content-disposition": 'attachment; filename="run-r.csv"',
                  },
              });
    });
    const route = sourceLoader()("app/api/projects/[projectId]/runs/[runId]/export/route.ts");
    const response = await route.GET(new Request("http://local/export?format=csv"), context);
    assert.equal(response.status, 200);
    assert.equal(await response.text(), "concept,criteria\ncafé,test\n");
    assert.equal(response.headers.get("content-disposition"), 'attachment; filename="run-r.csv"');
    assert.equal(calls.length, 2);
    assert.equal(calls[1].init.cache, "no-store");
});
test("results/export ownership, availability, contract errors and raw exceptions are sanitized", async (t) => {
    for (const [value, status] of [
        [{ ...run, projectId: "other" }, 404],
        [{ ...run, status: "Running" }, 409],
    ]) {
        const mock = t.mock.method(globalThis, "fetch", async () => Response.json(value));
        const route = sourceLoader()("app/api/projects/[projectId]/runs/[runId]/export/route.ts");
        assert.equal(
            (await route.GET(new Request("http://local/export?format=json"), context)).status,
            status,
        );
        assert.equal(mock.mock.callCount(), 1);
        mock.mock.restore();
    }
    let calls = 0;
    t.mock.method(globalThis, "fetch", async () =>
        ++calls === 1
            ? Response.json(run)
            : Response.json(
                  { detail: "private-synthetic-credential C:/private/session.pkl" },
                  { status: 500 },
              ),
    );
    const route = sourceLoader()("app/api/projects/[projectId]/runs/[runId]/export/route.ts");
    const response = await route.GET(new Request("http://local/export?format=json"), context);
    assert.equal(response.status, 500);
    assert.equal(response.headers.has("content-disposition"), false);
    assert.doesNotMatch(await response.text(), /private-synthetic|session.pkl/);
});
