import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { sourceLoader } from "./load-source.mjs";

test("model options are the intended subset of registered chat models", () => {
    const { modelOptions } = sourceLoader()("fixtures/models.ts");
    const registry = fs.readFileSync(
        new URL("../../text_lloom/src/text_lloom/llm_openai.py", import.meta.url),
        "utf8",
    );
    const names = [...registry.matchAll(/"([^"]+)":\s*\{\s*"context_window"/g)].map(
        (match) => match[1],
    );
    assert.deepEqual(
        Array.from(modelOptions, (option) => option.value).sort(),
        ["default", "gpt-4o", "gpt-4o-mini"].sort(),
    );
    for (const { value } of modelOptions) assert.ok(value === "default" || names.includes(value));
});

test("project summaries contain no costs; separate fixtures retain nulls and historical estimates", () => {
    const load = sourceLoader();
    const { projectFixtures } = load("fixtures/projects.ts");
    for (const project of projectFixtures)
        for (const run of project.runs) {
            assert.equal("estimatedCost" in run, false);
            assert.equal("actualCost" in run, false);
        }
    const { getFixtureRunCosts, getFixtureEstimatedCost } = load("fixtures/run-costs.fixtures.ts");
    assert.equal(getFixtureRunCosts("1", "run-3").estimatedCost, 0.42);
    assert.equal(getFixtureRunCosts("1", "run-1").actualCost, null);
    assert.equal(getFixtureEstimatedCost(projectFixtures[0].runs[0].configuration), 0.42);
    const { formatUsdCost } = load("fixtures/run-costs.ts");
    assert.equal(formatUsdCost(null), "Not available");
    assert.equal(formatUsdCost(0), "$0.00");
});

test("settings routes forward saved and unsaved requests safely without caching or retries", async (t) => {
    const calls = [];
    let body = { provider: "openai", model: "default", hasKey: true, credentialSource: "saved", apiKey: "never-return-this" };
    t.mock.method(globalThis, "fetch", async (url, init) => {
        calls.push({ url, init });
        return Response.json(body);
    });
    const load = sourceLoader();
    const route = load("app/api/settings/models/route.ts");
    const probe = load("app/api/settings/models/test/route.ts");
    let response = await route.GET();
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal("apiKey" in (await response.json()), false);
    assert.equal(calls[0].init.cache, "no-store");
    response = await route.PUT(
        new Request("http://local/api/settings/models", {
            method: "PUT",
            body: JSON.stringify({ provider: "openai", model: "gpt-4o", apiKey: "" }),
        }),
    );
    assert.equal(response.status, 200);
    assert.equal(JSON.parse(calls.at(-1).init.body).apiKey, "");
    body = { ok: true, error: null };
    await probe.POST(new Request("http://local/api/settings/models/test", { method: "POST" }));
    assert.equal(calls.at(-1).init.body, undefined);
    await probe.POST(
        new Request("http://local/api/settings/models/test", {
            method: "POST",
            body: JSON.stringify({
                provider: "openai",
                model: "gpt-4o-mini",
                apiKey: "dummy-only",
            }),
        }),
    );
    assert.equal(JSON.parse(calls.at(-1).init.body).apiKey, "dummy-only");
    assert.equal(calls.length, 4);
    assert.equal(calls.at(-1).init.signal.aborted, false);
});

test("developer metadata and unconfigured states are preserved; malformed metadata fails safely", async (t) => {
    let body = {
        provider: "other",
        model: "arbitrary-local-model",
        hasKey: true,
        credentialSource: "development",
        baseUrl: "http://localhost:1234/v1",
    };
    t.mock.method(globalThis, "fetch", async () => Response.json(body));
    const route = sourceLoader()("app/api/settings/models/route.ts");
    assert.equal((await (await route.GET()).json()).model, "arbitrary-local-model");
    body = { provider: "openai", model: "default", hasKey: false, credentialSource: "none" };
    assert.equal((await (await route.GET()).json()).hasKey, false);
    body = { apiKey: "unsafe-response" };
    const response = await route.GET();
    assert.equal(response.status, 502);
    assert.doesNotMatch(await response.text(), /unsafe-response/);
});

test("credential removal forwards DELETE and returns an empty no-store response", async (t) => {
    let call;
    t.mock.method(globalThis, "fetch", async (url, init) => {
        call = { url, init };
        return new Response(null, { status: 204 });
    });
    const route = sourceLoader()("app/api/settings/models/route.ts");
    const response = await route.DELETE();
    assert.equal(response.status, 204);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(call.init.method, "DELETE");
});

test("errors are allowlisted and backend validation never reflects submitted secrets", async (t) => {
    let status = 400,
        body = {
            detail: "Enter an API key. A blank key can only preserve a previously saved UI key.",
        };
    const mock = t.mock.method(globalThis, "fetch", async () => Response.json(body, { status }));
    const route = sourceLoader()("app/api/settings/models/route.ts");
    assert.match(await (await route.GET()).text(), /previously saved UI key/);
    for (const code of [400, 422, 500]) {
        status = code;
        body = { detail: "provider leaked dummy-secret" };
        assert.doesNotMatch(await (await route.GET()).text(), /dummy-secret/);
    }
    const before = mock.mock.callCount();
    const response = await route.PUT(
        new Request("http://local", { method: "PUT", body: '{"apiKey":"dummy-secret"' }),
    );
    assert.equal(response.status, 422);
    assert.doesNotMatch(await response.text(), /dummy-secret/);
    assert.equal(mock.mock.callCount(), before);
});

test("provider failure payloads and connection failures are sanitized", async (t) => {
    t.mock.method(globalThis, "fetch", async () =>
        Response.json({ ok: false, error: "dummy-secret" }),
    );
    const route = sourceLoader()("app/api/settings/models/test/route.ts");
    const request = () => new Request("http://local", { method: "POST" });
    assert.doesNotMatch(await (await route.POST(request())).text(), /dummy-secret/);
    t.mock.method(globalThis, "fetch", async () => {
        throw new Error("dummy-secret");
    });
    const response = await route.POST(request());
    assert.equal(response.status, 502);
    assert.match(await response.text(), /Unable to connect to the backend/);
});

test("unsupported input never reaches the backend", async (t) => {
    const mock = t.mock.method(globalThis, "fetch", async () => {
        throw new Error("must not call");
    });
    const route = sourceLoader()("app/api/settings/models/route.ts");
    for (const body of [
        { provider: "other", model: "default", apiKey: "dummy" },
        { provider: "openai", model: "unsupported", apiKey: "dummy" },
    ]) {
        const response = await route.PUT(
            new Request("http://local", { method: "PUT", body: JSON.stringify(body) }),
        );
        assert.equal(response.status, 422);
    }
    assert.equal(mock.mock.callCount(), 0);
});

test("connection-test deadline is 15 seconds and a timeout is not retried", async (t) => {
    const deadlines = [];
    t.mock.method(AbortSignal, "timeout", (milliseconds) => {
        deadlines.push(milliseconds);
        const controller = new AbortController();
        queueMicrotask(() => controller.abort());
        return controller.signal;
    });
    const mock = t.mock.method(globalThis, "fetch", async () => {
        await Promise.resolve();
        throw new Error("unsafe-timeout-details");
    });
    const route = sourceLoader()("app/api/settings/models/test/route.ts");
    const response = await route.POST(new Request("http://local", { method: "POST" }));
    assert.equal(response.status, 504);
    assert.deepEqual(deadlines, [15000]);
    assert.equal(mock.mock.callCount(), 1);
    assert.match(await response.text(), /timed out/);
});
