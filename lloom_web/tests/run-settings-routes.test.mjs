import test from "node:test";
import assert from "node:assert/strict";
import { sourceLoader } from "./load-source.mjs";

test("run deletion proxy checks project association and sends DELETE without caching", async (t) => {
    const calls = [];
    const run = {
        id: "r1", projectId: "p1", name: "Run 1", datasetId: "d1", created: "2026-11-26T12:00:00Z",
        status: "Completed", configuration: { datasetId: "d1", textColumn: "text", documentIdColumn: "id", targetConcepts: "6", seedPhrase: "", synthesisRounds: 1, automaticReview: true },
        estimatedCost: 0, actualCost: 0, model: null, latestJob: null,
    };
    t.mock.method(globalThis, "fetch", async (url, init) => {
        calls.push({ url, init });
        return calls.length === 1 ? Response.json(run) : new Response(null, { status: 204 });
    });
    const route = sourceLoader()("app/api/projects/[projectId]/runs/[runId]/route.ts");
    const response = await route.DELETE(new Request("http://local", { method: "DELETE" }), {
        params: Promise.resolve({ projectId: "p1", runId: "r1" }),
    });
    assert.equal(response.status, 204, await response.clone().text());
    assert.equal(calls.length, 2);
    assert.equal(calls[0].init.cache, "no-store");
    assert.equal(calls[1].init.method, "DELETE");
    assert.equal(calls[1].init.cache, "no-store");
});
