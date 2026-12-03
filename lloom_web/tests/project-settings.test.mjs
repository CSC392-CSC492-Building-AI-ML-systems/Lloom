import assert from "node:assert/strict";
import test from "node:test";
import { sourceLoader } from "./load-source.mjs";

test("project name validation and persisted-name confirmation are exact", () => {
    const contract = sourceLoader()(
        "app/projects/[projectId]/settings/project-settings-contract.ts",
    );
    assert.equal(contract.projectNameError("  \t "), "Project name is required.");
    assert.equal(contract.projectNameError(" New project "), "");
    assert.equal(contract.canConfirmProjectDeletion("Old name", "Old name"), true);
    assert.equal(contract.canConfirmProjectDeletion("Unsaved name", "Old name"), false);
    assert.equal(contract.canConfirmProjectDeletion("old name", "Old name"), false);
});

test("active-run deletion feedback is actionable", () => {
    const { projectDeletionFeedback } = sourceLoader()(
        "app/projects/[projectId]/settings/project-settings-contract.ts",
    );
    const feedback = projectDeletionFeedback(409);
    assert.equal(feedback.activeRun, true);
    assert.match(feedback.message, /cancel it or wait/i);
    assert.equal(projectDeletionFeedback(502).activeRun, false);
});

test("project mutation proxy forwards PATCH and DELETE without caching", async (t) => {
    const calls = [];
    t.mock.method(globalThis, "fetch", async (url, init) => {
        calls.push({ url, init });
        return init.method === "DELETE"
            ? new Response(null, { status: 204 })
            : Response.json({ id: "p1", name: "New name", description: "About" });
    });
    const load = sourceLoader();
    const route = load("app/api/projects/[projectId]/route.ts");
    const context = { params: Promise.resolve({ projectId: "p1" }) };
    const patch = await route.PATCH(
        new Request("http://localhost/api/projects/p1", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ name: "New name", description: "About" }),
        }),
        context,
    );
    assert.equal(patch.status, 200);
    assert.equal(calls[0].url.endsWith("/projects/p1"), true);
    assert.equal(calls[0].init.method, "PATCH");
    assert.equal(calls[0].init.cache, "no-store");
    assert.ok(load.revalidatedPaths.some(([path]) => path === "/"));
    assert.ok(load.revalidatedPaths.some(([path]) => path === "/projects/p1"));

    const deleted = await route.DELETE(new Request("http://localhost/api/projects/p1"), context);
    assert.equal(deleted.status, 204);
    assert.equal(calls[1].init.method, "DELETE");
    assert.equal(calls[1].init.cache, "no-store");
    assert.equal(load.revalidatedPaths.filter(([path]) => path === "/").length, 2);
});

test("project mutation proxy preserves 404 and active-job conflict responses", async (t) => {
    let status = 404;
    t.mock.method(globalThis, "fetch", async () =>
        Response.json(
            { detail: status === 409 ? "Active run prevents deletion." : "Project not found." },
            { status },
        ),
    );
    const route = sourceLoader()("app/api/projects/[projectId]/route.ts");
    const context = { params: Promise.resolve({ projectId: "foreign" }) };
    let response = await route.DELETE(new Request("http://localhost/api/projects/foreign"), context);
    assert.equal(response.status, 404);
    assert.equal((await response.json()).detail, "Project not found.");
    status = 409;
    response = await route.DELETE(new Request("http://localhost/api/projects/foreign"), context);
    assert.equal(response.status, 409);
    assert.equal((await response.json()).detail, "Active run prevents deletion.");
});
