import assert from "node:assert/strict";
import test from "node:test";
import { sourceLoader } from "./load-source.mjs";

test("dataset actions reflect run references and empty-project run availability", () => {
    const contract = sourceLoader()("app/projects/[projectId]/dataset-management-contract.ts");
    assert.equal(contract.canDeleteDataset(0), true);
    assert.equal(contract.canDeleteDataset(1), false);
    assert.match(contract.datasetReferenceMessage(2), /2 existing runs/i);
    assert.equal(contract.canCreateRun(0), false);
    assert.equal(contract.canCreateRun(1), true);
    assert.equal(contract.canSubmitDatasetUpload([]), false);
    assert.equal(contract.canSubmitDatasetUpload([{ status: "Valid" }]), true);
    assert.equal(contract.canSubmitDatasetUpload([{ status: "Validating" }]), false);
    assert.equal(contract.canSubmitDatasetUpload([{ status: "Error" }]), false);
});

test("dataset upload BFF forwards multipart data and refreshes project routes", async (t) => {
    const calls = [];
    t.mock.method(globalThis, "fetch", async (url, init) => {
        calls.push({ url, init });
        if (String(url).endsWith("/limits"))
            return Response.json({ requestBodyBytes: 20 * 1024 * 1024 });
        return Response.json({ datasets: [{ id: "d2", name: "extra.csv" }] }, { status: 201 });
    });
    const load = sourceLoader();
    const route = load("app/api/projects/[projectId]/datasets/route.ts");
    const form = new FormData();
    form.append("files", new Blob(["id,text\n1,hello\n"], { type: "text/csv" }), "extra.csv");
    const response = await route.POST(
        new Request("http://localhost/api/projects/p1/datasets", { method: "POST", body: form }),
        { params: Promise.resolve({ projectId: "p1" }) },
    );
    assert.equal(response.status, 201);
    assert.equal(calls.length, 2);
    assert.match(calls[1].url, /\/projects\/p1\/datasets$/);
    assert.equal(calls[1].init.cache, "no-store");
    assert.ok(calls[1].init.body instanceof ReadableStream);
    assert.match(await new Response(calls[1].init.body).text(), /hello/);
    assert.ok(load.revalidatedPaths.some(([path]) => path === "/projects/p1"));
    assert.ok(load.revalidatedPaths.some(([path]) => path === "/projects/p1/runs/new"));
});

test("dataset delete BFF preserves 404 and stale-reference conflicts", async (t) => {
    let status = 409;
    t.mock.method(globalThis, "fetch", async () =>
        Response.json(
            { detail: status === 409 ? "This dataset is used by an existing run." : "Dataset not found." },
            { status },
        ),
    );
    const route = sourceLoader()("app/api/projects/[projectId]/datasets/[datasetId]/route.ts");
    const context = { params: Promise.resolve({ projectId: "p1", datasetId: "d1" }) };
    let response = await route.DELETE(new Request("http://localhost/api/projects/p1/datasets/d1"), context);
    assert.equal(response.status, 409);
    assert.match((await response.json()).detail, /existing run/i);
    status = 404;
    response = await route.DELETE(new Request("http://localhost/api/projects/p1/datasets/d1"), context);
    assert.equal(response.status, 404);
});
