import assert from "node:assert/strict";

// Production frontend on 3001 -> settings_backend.py --drafts on 8001.
export async function verifyDrafts(page, baseUrl = "http://localhost:3001") {
    await page.goto(`${baseUrl}/projects/new`);
    await page.getByLabel("Project name *", { exact: true }).fill("Phase 2.4 isolated project");
    await page.getByLabel("Select dataset files (required)", { exact: true }).setInputFiles({
        name: "reviews.csv",
        mimeType: "text/csv",
        buffer: Buffer.from(
            "id,text\n1,The delivery was late.\n2,Great food and helpful staff.\n3,Excellent service.\n",
        ),
    });
    await page.getByRole("button", { name: "Create Project", exact: true }).click();
    await page.waitForURL(/\/projects\/[a-f0-9-]+$/);
    const projectUrl = page.url();
    const projectId = projectUrl.split("/").at(-1);
    await page.getByRole("link", { name: "New Run", exact: true }).click();
    const target = page.getByLabel("Target number of concepts", { exact: true });
    await target.fill("0");
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await page.getByText("Enter a positive whole number.", { exact: true }).waitFor();
    await target.fill("6");
    await page.getByLabel("Seed phrase (optional)", { exact: true }).fill("Delivery");
    const metadata = await (await page.request.get(`${baseUrl}/api/settings/models`)).json();
    if (!metadata.hasKey) {
        await page.getByRole("button", { name: "Next", exact: true }).click();
        await page
            .getByRole("link", { name: "Open Model Settings (new tab)", exact: true })
            .waitFor();
        assert.equal(await target.inputValue(), "6");
    }
    const saved = await page.request.put(`${baseUrl}/api/settings/models`, {
        data: { provider: "openai", model: "default", apiKey: "dummy-only" },
    });
    assert.equal(saved.status(), 200);
    await page.locator("form").evaluate((form) => {
        form.requestSubmit();
        form.requestSubmit();
    });
    await page.waitForURL(/\/runs\/[a-f0-9]+\/review$/);
    const reviewUrl = page.url();
    const runId = reviewUrl.split("/").at(-2);
    const getRun = async () =>
        (await page.request.get(`http://127.0.0.1:8001/runs/${runId}`)).json();
    let run = await getRun();
    assert.equal(
        await page.getByRole("button", { name: "Start Run", exact: true }).isDisabled(),
        false,
    );
    await page.getByText("Not yet recorded", { exact: true }).waitFor();
    assert.equal(run.configuration.seedPhrase, "Delivery");
    assert.equal(run.configuration.documentIdColumn, "");
    const dollars = (value) =>
        `~${new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(value)}`;
    await page.getByText(dollars(run.estimatedCost), { exact: true }).waitFor();
    assert.equal(
        await page.getByRole("button", { name: "Start Run", exact: true }).isDisabled(),
        false,
    );
    await page.reload();
    await page.getByText(dollars(run.estimatedCost), { exact: true }).waitFor();
    await page.getByRole("link", { name: "Cancel", exact: true }).click();
    await page.waitForURL(projectUrl);
    await page
        .getByRole("link", { name: /^Review Run / })
        .first()
        .waitFor();
    let listing = await (
        await page.request.get(`http://127.0.0.1:8001/projects/${projectId}`)
    ).json();
    assert.equal(listing.runs.length, 1);
    await page
        .getByRole("link", { name: /^Review Run / })
        .first()
        .click();
    await page.waitForURL(reviewUrl);
    await page.getByRole("link", { name: "Back", exact: true }).click();
    await page.waitForURL(/\/edit$/);
    assert.equal(await target.inputValue(), "6");
    await target.fill("12");
    await page.getByLabel("Document ID (optional)", { exact: true }).selectOption("id");
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await page.waitForURL(reviewUrl);
    run = await getRun();
    assert.equal(run.id, runId);
    assert.equal(run.configuration.targetConcepts, "12");
    assert.equal(run.configuration.documentIdColumn, "id");
    await page.getByText("12", { exact: true }).waitFor();
    await page.getByText(dollars(run.estimatedCost), { exact: true }).waitFor();
    await page.getByRole("link", { name: "Cancel", exact: true }).click();
    await page.waitForURL(projectUrl);
    listing = await (await page.request.get(`http://127.0.0.1:8001/projects/${projectId}`)).json();
    assert.equal(listing.runs.length, 1);
    assert.equal(listing.runs[0].id, runId);
    const invalid = await page.request.patch(`${baseUrl}/api/projects/${projectId}/runs/${runId}`, {
        data: { ...run.configuration, textColumn: "missing" },
    });
    assert.equal(invalid.status(), 422);
    assert.equal(
        (await invalid.json()).fields.textColumn,
        "Select a text column from this dataset.",
    );
    const otherResponse = await page.request.post(`${baseUrl}/api/projects`, {
        multipart: {
            name: "Other isolated project",
            files: {
                name: "other.csv",
                mimeType: "text/csv",
                buffer: Buffer.from("text\nAnother review\n"),
            },
        },
    });
    const other = await otherResponse.json();
    const mismatch = await page.request.patch(`${baseUrl}/api/projects/${other.id}/runs/${runId}`, {
        data: run.configuration,
    });
    assert.equal(mismatch.status(), 404);
    await page.goto(`${baseUrl}/projects/${other.id}/runs/${runId}/review`);
    await page.getByRole("heading", { name: "Run or project not found", exact: true }).waitFor();
    await page.goto(`${baseUrl}/projects/${projectId}/runs/missing/review`);
    await page.getByRole("heading", { name: "Run or project not found", exact: true }).waitFor();

    // Controlled stored states served by real FastAPI; never execute a run.
    await page.request.post(`http://127.0.0.1:8001/__test__/runs/${runId}/state?cost=unavailable`);
    await page.goto(reviewUrl);
    await page.getByText("Not available", { exact: true }).waitFor();
    await page.request.post(`http://127.0.0.1:8001/__test__/runs/${runId}/state?cost=zero`);
    await page.reload();
    await page.getByText("~$0.00", { exact: true }).waitFor();
    await page.request.post(`http://127.0.0.1:8001/__test__/runs/${runId}/state?status=Running`);
    const nonDraft = await page.request.patch(
        `${baseUrl}/api/projects/${projectId}/runs/${runId}`,
        { data: run.configuration },
    );
    assert.equal(nonDraft.status(), 409);
    await page.goto(reviewUrl.replace(/review$/, "edit"));
    await page.getByRole("heading", { name: "This run is Running", exact: true }).waitFor();

    // Controlled frontend failures test preserved inputs and ambiguous-creation guidance.
    await page.goto(`${projectUrl}/runs/new`);
    await page.request.post("http://127.0.0.1:8001/__test__/availability?fail=true");
    await page.reload();
    await page.getByRole("heading", { name: "Unable to load run data", exact: true }).waitFor();
    await page.request.post("http://127.0.0.1:8001/__test__/availability?fail=false");
    await page.getByRole("button", { name: "Try again", exact: true }).click();
    await page.getByLabel("Target number of concepts", { exact: true }).waitFor();
    await target.fill("9");
    const endpoint = `**/api/projects/${projectId}/runs`;
    let failure = 422;
    await page.route(endpoint, async (route) => {
        await new Promise((resolve) => setTimeout(resolve, 250));
        return route.fulfill({
            status: failure,
            json: { fields: { targetConcepts: "raw private data" }, detail: "unsafe" },
        });
    });
    await page.getByRole("button", { name: "Next", exact: true }).click();
    assert.equal(await target.isDisabled(), true);
    await page.getByText("Enter a positive whole number.", { exact: true }).waitFor();
    assert.equal(await target.inputValue(), "9");
    await target.fill("10");
    failure = 504;
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await page.getByRole("link", { name: "Check project workspace", exact: true }).waitFor();
    assert.equal(await target.inputValue(), "10");
    assert.doesNotMatch(await page.locator("main").innerText(), /raw private data|unsafe/);
    failure = 502;
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await page.getByRole("link", { name: "Check project workspace", exact: true }).waitFor();
    await page.unroute(endpoint);
    // Leaving the editor cancels/ignores its response; it must not navigate later.
    await page.route(endpoint, async (route) => {
        await new Promise((resolve) => setTimeout(resolve, 600));
        try {
            await route.fulfill({ status: 201, json: run });
        } catch {
            /* The browser may already have aborted this test response. */
        }
    });
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await page.locator('header a[href="/"]').click();
    await page.waitForURL(`${baseUrl}/`);
    await new Promise((resolve) => setTimeout(resolve, 800));
    assert.equal(page.url(), `${baseUrl}/`);
    await page.unroute(endpoint);
    await page.goto(`${projectUrl}/runs/new`);
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
        false,
    );
    await page.setViewportSize({ width: 1440, height: 1000 });
    return {
        passed: true,
        projectId,
        runId,
        createdDrafts: 1,
        actualBackend: true,
        seededCases: ["zero", "unavailable", "Running"],
        controlledFailures: [422, 504, 502],
    };
}
