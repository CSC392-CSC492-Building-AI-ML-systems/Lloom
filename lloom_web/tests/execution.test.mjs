import test from "node:test";
import assert from "node:assert/strict";
import { sourceLoader } from "./load-source.mjs";

const config = {
    datasetId: "d",
    textColumn: "text",
    documentIdColumn: "",
    targetConcepts: "6",
    seedPhrase: "",
    synthesisRounds: 1,
    automaticReview: true,
};
const job = (status = "Running", id = "j1") => ({
    id,
    status,
    step: "Distill",
    done: 0,
    total: 5,
    error: null,
});
const run = (status = "Draft", latestJob = null) => ({
    id: "r",
    projectId: "p",
    datasetId: "d",
    name: "Test",
    created: "2026-11-28T12:00:00Z",
    configuration: config,
    estimatedCost: 0,
    actualCost: null,
    model: null,
    status,
    latestJob,
});
const context = { params: Promise.resolve({ projectId: "p", runId: "r" }) };
const request = (intent, expectedJobId = null) =>
    new Request("http://local/api", {
        method: "POST",
        body: JSON.stringify({ intent, expectedJobId }),
    });
const flush = async () => {
    for (let i = 0; i < 12; i++) await Promise.resolve();
};
const deferred = () => {
    let resolve, reject;
    const promise = new Promise((a, b) => {
        resolve = a;
        reject = b;
    });
    return { promise, resolve, reject };
};

test("server run DTO strips raw errors and unexpected fields for SSR and scoped reads", async (t) => {
    const sensitive = "https://synthetic:private-synthetic-credential@example.invalid";
    const body = {
        ...run("Failed", { ...job("Failed"), step: sensitive, error: sensitive, rawError: sensitive }),
        rawError: sensitive,
    };
    t.mock.method(globalThis, "fetch", async () => Response.json(body));
    const load = sourceLoader();
    const safe = await load("lib/api/runs.ts").getRun("r");
    assert.doesNotMatch(JSON.stringify(safe), /private-synthetic|rawError/);
    const response = await load("app/api/projects/[projectId]/runs/[runId]/route.ts").GET(
        new Request("http://local"),
        context,
    );
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.doesNotMatch(await response.text(), /private-synthetic|rawError/);
});

test("fixed execution failure categories remain actionable and reject appended secrets", () => {
    const { safeExecutionError } = sourceLoader()("lib/api/execution-contract.ts");
    const messages = [
        "Authentication failed. Check the API key and account permissions.",
        "The provider rejected the request due to rate or quota limits. Try again later.",
        "Unable to connect to the provider. Check the endpoint and network.",
        "The provider request timed out. Check the provider before retrying.",
        "The model or API endpoint is unavailable. Check the configured model.",
        "The provider returned an invalid response. Check provider compatibility before retrying.",
        "Unable to construct models. Check model configuration and metadata.",
    ];
    for (const message of messages) {
        assert.equal(safeExecutionError(message), message);
        assert.doesNotMatch(safeExecutionError(`${message} private-synthetic-key`), /private-synthetic/);
    }
});

test("F6 run failures show their own message, not the generic one", () => {
    const { safeExecutionError } = sourceLoader()("lib/api/execution-contract.ts");
    for (const message of [
        "No concepts were generated. Try again, or change the seed or the dataset.",
        "Most scores failed, so the results would be unreliable. Check the model settings and try again.",
    ])
        assert.equal(safeExecutionError(message), message);
});

test("raw retrieval failures cannot be logged by Next as thrown provider payloads", async (t) => {
    t.mock.method(globalThis, "fetch", async () =>
        Response.json({ detail: "private-synthetic-credential" }, { status: 500 }),
    );
    await assert.rejects(sourceLoader()("lib/api/runs.ts").getRun("r"), (error) => {
        assert.equal(error.status, 500);
        assert.doesNotMatch(JSON.stringify(error) + error.stack, /private-synthetic/);
        return true;
    });
});

test("start/retry/cancel verify ownership, attempt and eligibility before bodyless forwarding", async (t) => {
    for (const [intent, state, latest, endpoint] of [
        ["start", "Draft", null, "start"],
        ["retry", "Failed", job("Failed"), "start"],
        ["cancel", "Running", job(), "cancel"],
    ]) {
        const calls = [];
        const mock = t.mock.method(globalThis, "fetch", async (url, init) => {
            calls.push({ url, init });
            return Response.json(
                calls.length === 1
                    ? run(state, latest)
                    : intent === "cancel"
                      ? job()
                      : { jobId: "new" },
            );
        });
        const route = sourceLoader()(
            `app/api/projects/[projectId]/runs/[runId]/${endpoint}/route.ts`,
        );
        const response = await route.POST(request(intent, latest?.id ?? null), context);
        assert.equal(response.status, 200);
        assert.equal(calls.length, 2);
        assert.ok(calls[1].url.endsWith(`/runs/r/${endpoint}`));
        assert.equal(calls[1].init.body, undefined);
        assert.equal(calls[1].init.method, "POST");
        mock.mock.restore();
    }
    for (const [value, expectedJobId, status] of [
        [{ ...run(), projectId: "other" }, null, 404],
        [run("Running", job()), "j1", 409],
        [run("Failed", job("Failed", "new")), "old", 409],
    ]) {
        const mock = t.mock.method(globalThis, "fetch", async () => Response.json(value));
        const route = sourceLoader()("app/api/projects/[projectId]/runs/[runId]/start/route.ts");
        assert.equal((await route.POST(request("start", expectedJobId), context)).status, status);
        assert.equal(mock.mock.callCount(), 1);
        mock.mock.restore();
    }
});

test("mutation failures preserve statuses, sanitize payloads and never retry", async (t) => {
    for (const status of [400, 404, 409, 422, 500]) {
        let calls = 0;
        const mock = t.mock.method(globalThis, "fetch", async () =>
            ++calls === 1
                ? Response.json(run())
                : Response.json({ detail: "private-synthetic-credential" }, { status }),
        );
        const route = sourceLoader()("app/api/projects/[projectId]/runs/[runId]/start/route.ts");
        const response = await route.POST(request("start"), context);
        assert.equal(response.status, status);
        assert.equal(calls, 2);
        assert.doesNotMatch(await response.text(), /private-synthetic/);
        mock.mock.restore();
    }
});

test("progress mapping and terminal consistency use backend measurements only", () => {
    const contract = sourceLoader()("lib/api/execution-contract.ts");
    assert.equal(contract.executionStage("Review"), "Synthesize");
    assert.equal(contract.executionStage("unknown"), null);
    for (const status of ["Completed", "Failed", "Cancelled", "Draft"])
        assert.equal(
            contract.shouldPollRun(run(status, status === "Draft" ? null : job(status))),
            false,
        );
    assert.equal(contract.shouldPollRun(run("Completed", job("Running"))), true);
    assert.equal(contract.jobFromApi({ ...job(), done: -1 }), undefined);
    assert.equal(
        contract.safeExecutionError("400: No model configured"),
        "No model is configured. Open Model Settings before retrying.",
    );
});

test("job validation and safe categories never reflect arbitrary provider text", () => {
    const { jobFromApi, safeExecutionError, shouldPollRun } = sourceLoader()(
        "lib/api/execution-contract.ts",
    );
    for (const change of [
        { status: "Draft" },
        { done: -1 },
        { total: 1.5 },
        { error: {} },
        { step: undefined },
    ])
        assert.equal(jobFromApi({ ...job(), ...change }), undefined);
    assert.equal(jobFromApi({ ...job(), step: "Unknown step" }).step, null);
    assert.match(safeExecutionError("400: No model configured"), /Open Model Settings/);
    assert.doesNotMatch(
        safeExecutionError("400: No model configured private-synthetic-credential"),
        /private-synthetic/,
    );
    for (const status of ["Draft", "Completed", "Failed", "Cancelled"])
        assert.equal(shouldPollRun(run(status, status === "Draft" ? null : job(status))), false);
    assert.equal(shouldPollRun(run("Completed", job("Running"))), true);
});

test("enabling another uncertain request never itself executes and stale reads cannot do so", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const { ExecutionController } = sourceLoader()("lib/api/execution-controller.ts");
    let writes = 0;
    const controller = new ExecutionController(run(), {
        read: async () => run(),
        mutate: async () => {
            writes++;
            throw new Error("response lost");
        },
    });
    t.after(() => controller.stop());
    controller.start();
    await flush();
    await controller.execute("start");
    await flush();
    assert.equal(controller.getSnapshot().uncertain, true);
    controller.allowAnotherRequest();
    assert.equal(controller.getSnapshot().uncertain, false);
    assert.equal(writes, 1);
    t.mock.timers.tick(10000);
    await flush();
    assert.equal(writes, 1);
});

test("polling waits from request completion, never overlaps, backs off and stops terminally", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const { ExecutionController } = sourceLoader()("lib/api/execution-controller.ts");
    let pending = deferred(),
        reads = 0;
    const controller = new ExecutionController(run("Running", job()), {
        read: () => {
            reads++;
            return pending.promise;
        },
        mutate: () => assert.fail("must never auto mutate"),
    });
    t.after(() => controller.stop());
    controller.start();
    controller.checkStatus();
    t.mock.timers.tick(10000);
    assert.equal(reads, 1);
    pending.resolve(run("Running", job()));
    await flush();
    pending = deferred();
    t.mock.timers.tick(1999);
    assert.equal(reads, 1);
    t.mock.timers.tick(1);
    assert.equal(reads, 2);
    pending.reject(new Error("offline"));
    await flush();
    assert.equal(controller.getSnapshot().run.status, "Running");
    assert.match(controller.getSnapshot().readError, /Connection/);
    pending = deferred();
    t.mock.timers.tick(4999);
    assert.equal(reads, 2);
    t.mock.timers.tick(1);
    assert.equal(reads, 3);
    pending.resolve(run("Completed", job("Completed")));
    await flush();
    t.mock.timers.tick(10000);
    assert.equal(reads, 3);
    assert.equal(controller.getSnapshot().readError, "");
});

test("visibility and teardown abort reads and ignore stale responses", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const { ExecutionController } = sourceLoader()("lib/api/execution-controller.ts");
    let pending = deferred(),
        signal,
        reads = 0;
    const controller = new ExecutionController(run("Running", job()), {
        read: (s) => {
            signal = s;
            reads++;
            return pending.promise;
        },
        mutate: () => assert.fail(),
    });
    controller.start();
    controller.setVisible(false);
    assert.equal(signal.aborted, true);
    pending.resolve(run("Failed", job("Failed")));
    await flush();
    t.mock.timers.tick(10000);
    assert.equal(reads, 1);
    assert.equal(controller.getSnapshot().run.status, "Running");
    pending = deferred();
    controller.setVisible(true);
    assert.equal(reads, 2);
    controller.stop();
    assert.equal(signal.aborted, true);
    pending.resolve(run("Failed", job("Failed")));
    await flush();
    t.mock.timers.tick(10000);
    assert.equal(reads, 2);
});

test("retry guards immediately, invalidates older reads and waits for new job metadata", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const { ExecutionController } = sourceLoader()("lib/api/execution-controller.ts");
    const old = deferred(),
        mutation = deferred(),
        fresh = deferred();
    let reads = 0,
        writes = 0;
    const controller = new ExecutionController(run("Failed", job("Failed")), {
        read: () => (++reads === 1 ? old.promise : fresh.promise),
        mutate: (intent, expected) => {
            writes++;
            assert.equal(intent, "retry");
            assert.equal(expected, "j1");
            return mutation.promise;
        },
    });
    t.after(() => controller.stop());
    controller.start();
    const accepted = controller.execute("retry");
    assert.equal(await controller.execute("retry"), false);
    assert.equal(writes, 1);
    old.resolve(run("Failed", job("Failed")));
    await flush();
    mutation.resolve({ jobId: "j2" });
    assert.equal(await accepted, true);
    assert.equal(controller.getSnapshot().awaitingJobId, "j2");
    fresh.resolve(run("Running", job("Running", "j2")));
    await flush();
    t.mock.timers.tick(0);
    await flush();
    assert.equal(controller.getSnapshot().run.latestJob.id, "j2");
    assert.equal(controller.getSnapshot().awaitingJobId, null);
});

test("ambiguous acceptance requires status checking and a separate explicit retry decision", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const { ExecutionController } = sourceLoader()("lib/api/execution-controller.ts");
    let current = run(),
        writes = 0;
    const controller = new ExecutionController(current, {
        read: async () => current,
        mutate: async () => {
            writes++;
            throw new Error("lost response");
        },
    });
    t.after(() => controller.stop());
    controller.start();
    await flush();
    assert.equal(await controller.execute("start"), false);
    await flush();
    assert.equal(controller.getSnapshot().uncertain, true);
    assert.equal(controller.getSnapshot().checkedUncertainty, true);
    assert.equal(await controller.execute("start"), false);
    assert.equal(writes, 1);
    current = run("Running", job("Running", "accepted-later"));
    await controller.checkStatus();
    assert.equal(controller.getSnapshot().uncertain, false);
    assert.equal(writes, 1);
});

test("acknowledged cancellation retains active status until authoritative confirmation", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const { ExecutionController } = sourceLoader()("lib/api/execution-controller.ts");
    let current = run("Running", job()),
        writes = 0;
    const controller = new ExecutionController(current, {
        read: async () => current,
        mutate: async () => {
            writes++;
            return job();
        },
    });
    t.after(() => controller.stop());
    controller.start();
    await flush();
    assert.equal(await controller.execute("cancel"), true);
    await flush();
    assert.equal(controller.getSnapshot().run.status, "Running");
    assert.equal(controller.getSnapshot().cancellationJobId, "j1");
    assert.equal(await controller.execute("cancel"), false);
    assert.equal(writes, 1);
    current = run("Completed", job("Completed"));
    await controller.checkStatus();
    assert.equal(controller.getSnapshot().run.status, "Completed");
    assert.equal(controller.getSnapshot().cancellationJobId, null);
});
