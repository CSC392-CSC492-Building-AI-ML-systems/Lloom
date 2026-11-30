import test from "node:test";
import assert from "node:assert/strict";
import { sourceLoader } from "./load-source.mjs";

const load = sourceLoader();
const contract = load("app/projects/[projectId]/runs/run-settings-contract.ts");
const run = {
    id: "r1",
    projectId: "p1",
    name: "Original",
    datasetId: "d1",
    created: "2026-11-26T12:00:00Z",
    status: "Completed",
    configuration: {
        datasetId: "d1",
        textColumn: "text",
        documentIdColumn: "id",
        targetConcepts: "6",
        seedPhrase: "late",
        synthesisRounds: 2,
        automaticReview: true,
        model: { provider: "operator" },
    },
    estimatedCost: 1,
    actualCost: 2,
    model: { provider: "openai", model: "x" },
    latestJob: { id: "j", status: "Completed", step: null, done: 0, total: 0, error: null },
};

test("run name validation, persisted-name deletion confirmation and conflict feedback", () => {
    assert.equal(contract.runNameError("  "), "Enter a run name.");
    assert.equal(contract.runNameError(" name "), "");
    assert.equal(contract.canConfirmRunDeletion("Original", "Original"), true);
    assert.equal(contract.canConfirmRunDeletion("Original (Copy)", "Original"), false);
    assert.match(contract.runDeletionFeedback(409), /Open Progress/);
});

test("duplicate payload copies only configuration into a fresh named draft", () => {
    assert.equal(
        JSON.stringify(contract.duplicateDraftPayload(run)),
        JSON.stringify({
            datasetId: "d1",
            textColumn: "text",
            documentIdColumn: "id",
            targetConcepts: "6",
            seedPhrase: "late",
            synthesisRounds: 2,
            automaticReview: true,
            name: "Original (Copy)",
        }),
    );
});

test("metadata route forwards only rename and returns private no-store response", async (t) => {
    const calls = [];
    t.mock.method(globalThis, "fetch", async (url, init) => {
        calls.push({ url, init });
        return Response.json({ ...run, name: "Renamed" });
    });
    const route = load("app/api/projects/[projectId]/runs/[runId]/metadata/route.ts");
    const response = await route.PATCH(
        new Request("http://local", { method: "PATCH", body: JSON.stringify({ name: "Renamed" }) }),
        {
            params: Promise.resolve({ projectId: "p1", runId: "r1" }),
        },
    );
    assert.equal(response.status, 200);
    assert.equal(calls.length, 2); // project/run ownership check, then metadata update
    assert.ok(calls[0].url.endsWith("/runs/r1"));
    assert.ok(calls[1].url.endsWith("/runs/r1/metadata"));
    assert.deepEqual(JSON.parse(calls[1].init.body), { name: "Renamed" });
    assert.match(response.headers.get("cache-control"), /no-store/);
});

test("metadata route rejects blank or extra fields before forwarding", async (t) => {
    const mock = t.mock.method(globalThis, "fetch", async () => Response.json(run));
    const route = sourceLoader()("app/api/projects/[projectId]/runs/[runId]/metadata/route.ts");
    for (const body of [{ name: "  " }, { name: "New", status: "Completed" }]) {
        const response = await route.PATCH(
            new Request("http://local", { method: "PATCH", body: JSON.stringify(body) }),
            { params: Promise.resolve({ projectId: "p1", runId: "r1" }) },
        );
        assert.equal(response.status, 422);
    }
    assert.equal(mock.mock.callCount(), 0);
});
