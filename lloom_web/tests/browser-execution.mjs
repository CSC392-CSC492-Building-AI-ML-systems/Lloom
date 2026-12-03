import assert from "node:assert/strict";

// Production Next -> isolated settings_backend.py --execution; all provider I/O blocked.
export async function verifyExecution(page, baseUrl = "http://localhost:3001") {
    const backend = process.env.LLOOM_TEST_BACKEND_URL || "http://127.0.0.1:8001";
    const control = async (query) => {
        assert.equal(
            (await page.request.post(`${backend}/__test__/execution?${query}`)).status(),
            200,
        );
    };
    const release = async () => page.request.post(`${backend}/__test__/release`);
    const read = async (id) => (await page.request.get(`${backend}/runs/${id}`)).json();
    const waitStatus = async (id, status) => {
        for (let i = 0; i < 100; i++) {
            const value = await read(id);
            if (value.status === status) return value;
            await page.waitForTimeout(100);
        }
        throw new Error(`Run did not reach ${status}`);
    };
    const waitGate = async (name) => {
        for (let i = 0; i < 100; i++) {
            if (
                (await (await page.request.get(`${backend}/__test__/execution`)).json()).entered ===
                name
            )
                return;
            await page.waitForTimeout(100);
        }
        throw new Error(`Operation did not enter ${name} gate`);
    };
    let projectId;
    const created = [];
    try {
        await page.request.put(`${baseUrl}/api/settings/models`, {
            data: { provider: "openai", model: "default", apiKey: "dummy-only" },
        });
        await page.goto(`${baseUrl}/projects/new`);
        await page
            .getByLabel("Project name *", { exact: true })
            .fill("Phase 2.5 offline execution");
        await page.getByLabel("Select dataset files (required)", { exact: true }).setInputFiles({
            name: "execution.csv",
            mimeType: "text/csv",
            buffer: Buffer.from(
                "id,text\n1,The delivery was late.\n2,Great food and service.\n3,Helpful delivery staff.\n",
            ),
        });
        await page.getByRole("button", { name: "Create Project", exact: true }).click();
        await page.waitForURL(/\/projects\/[a-f0-9-]+$/);
        const projectUrl = page.url();
        projectId = projectUrl.split("/").at(-1);
        await page.getByRole("link", { name: "New Run", exact: true }).click();
        await page.getByRole("button", { name: "Next", exact: true }).click();
        await page.waitForURL(/\/runs\/[a-f0-9]+\/review$/);
        const reviewUrl = page.url(),
            runId = reviewUrl.split("/").at(-2);
        created.push(runId);
        const progressUrl = reviewUrl.replace(/review$/, "progress");
        const api = `${baseUrl}/api/projects/${projectId}/runs/${runId}`;
        assert.equal((await read(runId)).status, "Draft");
        await page.reload();
        assert.equal((await read(runId)).status, "Draft"); // render/prefetch never starts
        await control("hold=distill");
        // Same event-loop turn: duplicate clicks must produce exactly one start.
        let starts = 0;
        page.on("request", (req) => {
            if (req.method() === "POST" && req.url().endsWith(`/runs/${runId}/start`)) starts++;
        });
        await page.getByRole("button", { name: "Start Run", exact: true }).evaluate((button) => {
            button.click();
            button.click();
        });
        await page.waitForURL(progressUrl);
        await waitGate("distill");
        const first = await waitStatus(runId, "Running");
        assert.equal(starts, 1);
        await page.getByRole("heading", { name: "Run in Progress", exact: true }).waitFor();
        await page.getByText(/Generation operations completed: 0 \/ /).waitFor();
        await page.reload();
        await page.getByRole("heading", { name: "Run in Progress", exact: true }).waitFor();
        await page.getByRole("link", { name: "Back to Project", exact: true }).click();
        await page.waitForURL(projectUrl);
        await page.locator(`a[href$="/${runId}/progress"]`).click();
        await page.waitForURL(progressUrl);
        // Controlled frontend polling outage; the actual worker stays Running.
        await page.route(`**/api/projects/${projectId}/runs/${runId}`, (route) =>
            route.fulfill({ status: 503, json: { detail: "offline" } }),
        );
        await page.getByText(/Connection to run status was lost/).waitFor({ timeout: 10000 });
        await page.getByRole("heading", { name: "Run in Progress", exact: true }).waitFor();
        await page.unroute(`**/api/projects/${projectId}/runs/${runId}`);
        await page.getByRole("button", { name: "Check Status", exact: true }).click();
        await page.getByText(/Connection to run status was lost/).waitFor({ state: "hidden" });
        await page.setViewportSize({ width: 390, height: 844 });
        assert.equal(
            await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
            false,
        );
        await page.setViewportSize({ width: 1440, height: 1000 });
        await release();
        const completed = await waitStatus(runId, "Completed");
        await page
            .getByRole("heading", { name: "Run Completed", exact: true })
            .waitFor({ timeout: 10000 });
        assert.equal(completed.actualCost, 0.03);
        assert.equal(completed.model.provider, "openai");
        await page.getByText("$0.03", { exact: true }).waitFor();
        await page.getByRole("link", { name: "View Results", exact: true }).waitFor();
        assert.equal(
            (
                await page.request.post(`${api}/start`, {
                    data: { intent: "start", expectedJobId: first.latestJob.id },
                })
            ).status(),
            409,
        );
        await page.getByRole("link", { name: "Back to Project", exact: true }).click();
        await page.waitForURL(projectUrl);
        await page.getByRole("cell", { name: "Completed", exact: true }).waitFor();
        await page.locator(`a[href$="/${runId}/progress"]`).click();
        await page.getByRole("heading", { name: "Run Completed", exact: true }).waitFor();

        const draft = async () => {
            const response = await page.request.post(`${baseUrl}/api/projects/${projectId}/runs`, {
                data: completed.configuration,
            });
            assert.equal(response.status(), 201);
            const value = await response.json();
            created.push(value.id);
            return value.id;
        };
        const open = async (id) => page.goto(`${projectUrl}/runs/${id}/review`);
        const start = async (id) => {
            await open(id);
            await page.getByRole("button", { name: "Start Run", exact: true }).click();
            await page.waitForURL(`${projectUrl}/runs/${id}/progress`);
        };
        const retry = async () => {
            await page.getByRole("button", { name: "Retry", exact: true }).click();
            await page
                .getByRole("dialog")
                .getByRole("button", { name: "Confirm Retry", exact: true })
                .click();
        };
        // Real cooperative cancellation: held operation continues until released.
        const cancelId = await draft();
        await control("hold=distill");
        await start(cancelId);
        await waitGate("distill");
        // A second real job queues behind the held worker and cancels immediately.
        const queuedId = await draft();
        await start(queuedId);
        await waitStatus(queuedId, "Pending");
        await page.getByRole("button", { name: "Cancel Run", exact: true }).click();
        await waitStatus(queuedId, "Cancelled");
        await page
            .getByRole("heading", { name: "Run Cancelled", exact: true })
            .waitFor({ timeout: 10000 });
        await page.goto(`${projectUrl}/runs/${cancelId}/progress`);
        await page.getByRole("button", { name: "Cancel Run", exact: true }).click();
        await page.getByRole("button", { name: "Cancellation requested", exact: true }).waitFor();
        assert.equal((await read(cancelId)).status, "Running");
        await release();
        await waitStatus(cancelId, "Cancelled");
        await page
            .getByRole("heading", { name: "Run Cancelled", exact: true })
            .waitFor({ timeout: 10000 });
        // New job, same run, explicitly confirmed retry; zero is a real value.
        const previous = (await read(cancelId)).latestJob.id;
        await control("hold=score&cost=0");
        await retry();
        await waitGate("score");
        let attempt = await waitStatus(cancelId, "Running");
        assert.notEqual(attempt.latestJob.id, previous);
        await page.getByText(/Concept scoring tasks completed: 0 \/ /).waitFor({ timeout: 10000 });
        await release();
        assert.equal((await waitStatus(cancelId, "Completed")).actualCost, 0);
        await page
            .getByRole("heading", { name: "Run Completed", exact: true })
            .waitFor({ timeout: 10000 });
        await page.getByText("$0.00", { exact: true }).waitFor();

        // Synthetic provider secrets must be absent from native and frontend job errors.
        const failedId = await draft();
        await control("fail=true");
        await start(failedId);
        const failed = await waitStatus(failedId, "Failed");
        assert.doesNotMatch(failed.latestJob.error, /private-synthetic-credential/);
        assert.match(failed.latestJob.error, /Execution failed/);
        await page
            .getByRole("heading", { name: "Run Failed", exact: true })
            .waitFor({ timeout: 10000 });
        const safeApi = `${baseUrl}/api/projects/${projectId}/runs/${failedId}`;
        assert.doesNotMatch(
            await (await page.request.get(safeApi)).text(),
            /private-synthetic-credential/,
        );
        const html = await (
            await page.request.get(`${projectUrl}/runs/${failedId}/progress`)
        ).text();
        assert.doesNotMatch(html, /private-synthetic-credential/);
        await page.reload();
        assert.doesNotMatch(await page.locator("main").innerText(), /private-synthetic-credential/);
        // Ambiguous retry response AFTER native backend acceptance. Recovery
        // discovers its new job; no second start or automatic retry occurs.
        await control("hold=distill");
        let retryRequests = 0;
        await page.route(`**/api/projects/${projectId}/runs/${failedId}/start`, async (route) => {
            retryRequests++;
            const response = await route.fetch();
            assert.equal(response.status(), 200);
            await route.fulfill({ status: 502, json: { detail: "response lost" } });
        });
        await retry();
        await waitGate("distill");
        await page
            .getByRole("heading", { name: "Run in Progress", exact: true })
            .waitFor({ timeout: 10000 });
        assert.notEqual((await read(failedId)).latestJob.id, failed.latestJob.id);
        assert.equal(retryRequests, 1);
        await page.unroute(`**/api/projects/${projectId}/runs/${failedId}/start`);
        await release();
        await waitStatus(failedId, "Completed");

        // Completion wins cancellation after the final progress callback.
        const raceId = await draft();
        await control("hold=finish");
        await start(raceId);
        await waitGate("finish");
        await page.getByRole("button", { name: "Cancel Run", exact: true }).click();
        await page.getByRole("button", { name: "Cancellation requested", exact: true }).waitFor();
        await release();
        await waitStatus(raceId, "Completed");
        await page
            .getByRole("heading", { name: "Run Completed", exact: true })
            .waitFor({ timeout: 10000 });

        // Lost initial-start response after actual acceptance: recover through
        // status and an explicit Progress link, never automatically start again.
        const ambiguousId = await draft();
        await control("hold=distill");
        let ambiguousStarts = 0;
        await page.route(
            `**/api/projects/${projectId}/runs/${ambiguousId}/start`,
            async (route) => {
                ambiguousStarts++;
                const response = await route.fetch();
                assert.equal(response.status(), 200);
                await route.fulfill({ status: 502, json: { detail: "response lost" } });
            },
        );
        await open(ambiguousId);
        await page.getByRole("button", { name: "Start Run", exact: true }).click();
        await waitGate("distill");
        await page.getByRole("link", { name: "Open Progress", exact: true }).click();
        await page.waitForURL(`${projectUrl}/runs/${ambiguousId}/progress`);
        assert.equal(ambiguousStarts, 1);
        await page.unroute(`**/api/projects/${projectId}/runs/${ambiguousId}/start`);
        await release();
        await waitStatus(ambiguousId, "Completed");

        // Missing model settings fail asynchronously through actual JobManager.
        const missingId = await draft();
        await control("");
        await page.request.delete(`${backend}/__test__/settings`);
        await start(missingId);
        await waitStatus(missingId, "Failed");
        await page
            .getByText("No model is configured. Open Model Settings before retrying.", {
                exact: true,
            })
            .waitFor({ timeout: 10000 });
        await page.request.put(`${baseUrl}/api/settings/models`, {
            data: { provider: "openai", model: "default", apiKey: "dummy-only" },
        });
        // Ownership applies to reads, starts and cancellations.
        for (const endpoint of ["", "/start", "/cancel"]) {
            const url = `${baseUrl}/api/projects/unrelated/runs/${missingId}${endpoint}`;
            const response = endpoint
                ? await page.request.post(url, {
                      data: {
                          intent: endpoint === "/start" ? "retry" : "cancel",
                          expectedJobId: (await read(missingId)).latestJob.id,
                      },
                  })
                : await page.request.get(url);
            assert.equal(response.status(), 404);
        }
        await page.goto(`${baseUrl}/projects/unrelated/runs/${missingId}/progress`);
        await page.getByRole("heading", { name: "Run not found", exact: true }).waitFor();
        return {
            passed: true,
            actualFastAPI: true,
            projectId,
            runIds: created,
            nativeLifecycle: [
                "Completed",
                "Cancelled",
                "Failed",
                "same-ID retry",
                "late cancellation completion",
                "missing models",
            ],
            controlledFrontend: ["polling 503", "accepted retry response loss"],
            desktopMobile: true,
        };
    } finally {
        await release();
        await page.unrouteAll({ behavior: "ignoreErrors" });
        await page.setViewportSize({ width: 1440, height: 1000 });
    }
}
