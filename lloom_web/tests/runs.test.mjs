import test from "node:test";
import assert from "node:assert/strict";
import { sourceLoader } from "./load-source.mjs";

const configuration = {
    datasetId: "d1",
    textColumn: "text",
    documentIdColumn: "",
    targetConcepts: "6",
    seedPhrase: "",
    synthesisRounds: 1,
    automaticReview: true,
};
const run = (changes = {}) => ({
    id: "r1",
    projectId: "p1",
    name: "Run 1",
    datasetId: "d1",
    created: "2026-11-26T12:00:00Z",
    status: "Draft",
    configuration,
    estimatedCost: 0.42,
    actualCost: null,
    model: null,
    latestJob: null,
    ...changes,
});
const context = (projectId = "p1", runId = "r1") => ({
    params: Promise.resolve({ projectId, runId }),
});
const request = (method, body = configuration) =>
    new Request("http://local/api", { method, body: JSON.stringify(body) });

test("run-detail contract handles nullable costs, real zero and numeric target inputs", () => {
    const { runFromApi } = sourceLoader()("lib/api/run-contract.ts");
    for (const estimatedCost of [null, 0, 0.42])
        assert.equal(runFromApi(run({ estimatedCost })).estimatedCost, estimatedCost);
    assert.equal(
        runFromApi(run({ configuration: { ...configuration, targetConcepts: 12 } })).configuration
            .targetConcepts,
        "12",
    );
    for (const change of [
        { estimatedCost: undefined },
        { actualCost: -1 },
        { model: undefined },
        { latestJob: undefined },
        { status: "Unknown" },
    ])
        assert.equal(runFromApi(run(change)), undefined);
});

test("create forwards complete config/name once, no-store and 60-second deadline", async (t) => {
    const calls = [],
        deadlines = [];
    const originalTimeout = AbortSignal.timeout;
    t.mock.method(AbortSignal, "timeout", (value) => {
        deadlines.push(value);
        return originalTimeout(value);
    });
    t.mock.method(globalThis, "fetch", async (url, init) => {
        calls.push({ url, init });
        return Response.json(run());
    });
    const route = sourceLoader()("app/api/projects/[projectId]/runs/route.ts");
    const response = await route.POST(
        request("POST", { ...configuration, name: "My draft" }),
        context(),
    );
    assert.equal(response.status, 201);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].init.method, "POST");
    assert.equal(JSON.parse(calls[0].init.body).name, "My draft");
    assert.equal(calls[0].init.cache, "no-store");
    assert.deepEqual(deadlines, [60000]);
    assert.equal(response.headers.get("cache-control"), "no-store");
});

test("editing reads ownership/status and PATCHes the same ID with complete configuration", async (t) => {
    const calls = [];
    t.mock.method(globalThis, "fetch", async (url, init) => {
        calls.push({ url, init });
        return Response.json(run({ estimatedCost: 0.7 }));
    });
    const route = sourceLoader()("app/api/projects/[projectId]/runs/[runId]/route.ts");
    const response = await route.PATCH(request("PATCH"), context());
    assert.equal(response.status, 200);
    assert.equal(calls.length, 2);
    assert.ok(calls.every((call) => call.url.endsWith("/runs/r1")));
    assert.equal(calls[1].init.method, "PATCH");
    assert.equal(JSON.parse(calls[1].init.body).documentIdColumn, "");
    assert.equal((await response.json()).id, "r1");
});

test("cross-project and non-Draft requests cannot mutate a run", async (t) => {
    for (const [body, expected] of [
        [run({ projectId: "other" }), 404],
        [run({ status: "Running" }), 409],
    ]) {
        const mock = t.mock.method(globalThis, "fetch", async () => Response.json(body));
        const route = sourceLoader()("app/api/projects/[projectId]/runs/[runId]/route.ts");
        assert.equal((await route.PATCH(request("PATCH"), context())).status, expected);
        assert.equal(mock.mock.callCount(), 1);
        mock.mock.restore();
    }
});

test("structured and Pydantic field errors preserve known fields without echoing raw data", async (t) => {
    let detail = { textColumn: "untrusted-input", unknown: "do-not-echo" };
    t.mock.method(globalThis, "fetch", async () => Response.json({ detail }, { status: 422 }));
    const route = sourceLoader()("app/api/projects/[projectId]/runs/route.ts");
    let response = await route.POST(request("POST"), context());
    let body = await response.json();
    assert.equal(body.fields.textColumn, "Select a text column from this dataset.");
    assert.doesNotMatch(JSON.stringify(body), /untrusted-input|do-not-echo/);
    detail = {
        textColumn:
            "Document text in row 3 exceeds 8,000 characters. Edit the source dataset and upload it again; LLooM does not truncate documents.",
    };
    response = await route.POST(request("POST"), context());
    body = await response.json();
    assert.match(body.fields.textColumn, /8,000 characters/);
    detail = [{ loc: ["body", "targetConcepts"], msg: "unsafe", input: "private" }];
    response = await route.POST(request("POST"), context());
    body = await response.json();
    assert.equal(body.fields.targetConcepts, "Enter a positive whole number.");
    assert.doesNotMatch(JSON.stringify(body), /private|unsafe/);
});

test("missing settings, server rejection and unavailable backend remain distinct and never retry", async (t) => {
    for (const status of [400, 404, 409, 500]) {
        const mock = t.mock.method(globalThis, "fetch", async () =>
            Response.json({ detail: "unsafe" }, { status }),
        );
        const route = sourceLoader()("app/api/projects/[projectId]/runs/route.ts");
        const response = await route.POST(request("POST"), context());
        const body = await response.json();
        assert.equal(response.status, status);
        assert.equal(body.modelSettingsRequired, status === 400);
        assert.doesNotMatch(body.detail, /unsafe/);
        assert.equal(mock.mock.callCount(), 1);
        mock.mock.restore();
    }
    t.mock.method(globalThis, "fetch", async () => {
        throw new Error("offline");
    });
    const route = sourceLoader()("app/api/projects/[projectId]/runs/route.ts");
    assert.equal((await route.POST(request("POST"), context())).status, 502);
});




// New F4 Forntend test suites

// proving same col check we added in rin-configuration.ts on line 30 hold.

test("configuration rejects an ID column that is also the text column", () => {
    const { validateConfiguration } = sourceLoader()(
        "app/projects/[projectId]/runs/new/run-configuration.ts",
    );

    const configuration = {
        datasetId: "d1",
        textColumn: "text",
        documentIdColumn: "text",
        targetConcepts: "6",
        seedPhrase: "",
        synthesisRounds: 1,
        automaticReview: true,
    };
    const datasets = [
        {id: "d1",name: "Reviews",columns: ["doc_id", "text"], textColumns: ["text"],},
    ];
    
    const errors = validateConfiguration(configuration, datasets);

    assert.equal(errors.documentIdColumn,"Choose an ID column that is different from the text column.",);
    assert.equal(Object.keys(errors).length, 1);
});


//testing F4 frontend's backend-error mapper in run-contract.ts. Testing the for-loop

test("run field errors preserve approved backend ID-column messages", () => {
    const { runFieldErrors } = sourceLoader()("lib/api/run-contract.ts");

    const sameColumn = runFieldErrors({documentIdColumn:"Choose an ID column that is different from the text column.",});
    assert.equal(sameColumn.documentIdColumn,"Choose an ID column that is different from the text column.",);

    const duplicateOrMissing = runFieldErrors({documentIdColumn: "Every row needs its own ID. This column has missing or repeated values.",});
    assert.equal(
        duplicateOrMissing.documentIdColumn,
        "Every row needs its own ID. This column has missing or repeated values.",
    );
});
