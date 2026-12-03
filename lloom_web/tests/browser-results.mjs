import assert from "node:assert/strict";

// Production Next -> settings_backend.py --results --drafts. Real B10 sessions,
// native JobManager transitions; fake operations only, never provider I/O.
export async function verifyResults(page, baseUrl = "http://localhost:3001") {
    const backend = process.env.LLOOM_TEST_BACKEND_URL || "http://127.0.0.1:8001";
    const json = async (url) => (await page.request.get(url)).json();
    const save = await page.request.put(`${baseUrl}/api/settings/models`, {
        data: { provider: "openai", model: "default", apiKey: "dummy-only" },
    });
    assert.equal(save.status(), 200);
    await page.goto(`${baseUrl}/projects/new`);
    await page.getByLabel("Project name *", { exact: true }).fill("Phase 2.6 isolated results");
    const csv =
        "id,text,rating,source,flag,constant\n" +
        Array.from(
            { length: 12 },
            (_, i) =>
                `"doc / review ${i}","Delivery café <script>not HTML</script> ${i}\nSecond line",${i === 9 ? "" : i % 5},${i % 2 ? "app" : "web"},${i % 2 ? "true" : "false"},5`,
        ).join("\n") +
        "\n";
    await page
        .getByLabel("Select dataset files (required)", { exact: true })
        .setInputFiles({ name: "results.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
    await page.getByRole("button", { name: "Create Project", exact: true }).click();
    await page.waitForURL(/\/projects\/[a-f0-9-]+$/);
    const projectUrl = page.url(),
        projectId = projectUrl.split("/").at(-1);
    await page.getByRole("link", { name: "New Run", exact: true }).click();
    await page.locator("#textColumn").selectOption("text");
    await page.getByLabel("Document ID (optional)", { exact: true }).selectOption("id");
    await page.getByLabel("Target number of concepts", { exact: true }).fill("3");
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await page.waitForURL(/\/review$/);
    const reviewUrl = page.url(),
        runId = reviewUrl.split("/").at(-2),
        resultsUrl = reviewUrl.replace(/review$/, "results");
    const scoped = `${baseUrl}/api/projects/${projectId}/runs/${runId}`;
    // Non-Completed results are availability errors, never simulated previews.
    await page.goto(resultsUrl);
    await page.getByRole("heading", { name: "Results are not available", exact: true }).waitFor();
    assert.equal((await page.request.get(`${scoped}/export?format=csv`)).status(), 409);
    await page.goto(reviewUrl);
    await page.getByRole("button", { name: "Start Run", exact: true }).click();
    await page.waitForURL(/\/progress$/);
    await page
        .getByRole("heading", { name: "Run Completed", exact: true })
        .waitFor({ timeout: 30000 });
    await page.getByRole("link", { name: "View Results", exact: true }).click();
    await page.waitForURL(resultsUrl);
    const actual = await json(`${backend}/runs/${runId}/results`);
    assert.equal(actual.documents.length, 12);
    assert.equal(actual.concepts.length, 3);
    assert.equal(actual.provenance, undefined);
    const delivery = actual.concepts.find((c) => c.name === "Delivery");
    const counts = new Map(
        actual.concepts.map((c) => [
            c.id,
            actual.scores.filter(
                (s) => s.conceptId === c.id && s.score !== null && s.score >= actual.matchThreshold,
            ).length,
        ]),
    );
    await page.getByRole("heading", { name: "Concept Explorer", exact: true }).waitFor();
    await page.getByText(/66\.7% confirmed/).waitFor();
    await page
        .getByText(/Coverage: 11 \/ 12/)
        .first()
        .waitFor();
    await page
        .getByRole("link", {
            name: `Delivery: ${counts.get(delivery.id)} matching documents. Open concept details.`,
            exact: true,
        })
        .waitFor();
    await page
        .getByRole("link", {
            name: "Zero matches: 0 matching documents. Open concept details.",
            exact: true,
        })
        .waitFor();
    const group = page.getByLabel("Group by dataset column", { exact: true });
    const rating = actual.groupings.find((g) => g.id === "rating");
    await group.selectOption("rating");
    for (const bin of rating.slices) {
        const matched = new Set(
            actual.scores
                .filter(
                    (s) =>
                        s.conceptId === delivery.id &&
                        s.score !== null &&
                        s.score >= actual.matchThreshold,
                )
                .map((s) => s.documentId),
        );
        const count = actual.documents.filter(
            (d) =>
                matched.has(d.id) &&
                (bin.kind === "missing"
                    ? d.metadata.rating == null
                    : typeof d.metadata.rating === "number" &&
                      d.metadata.rating > bin.lowerExclusive &&
                      d.metadata.rating <= bin.upperInclusive),
        ).length;
        await page
            .getByRole("link", {
                name: `Delivery, ${bin.label}: ${count} matching documents`,
                exact: true,
            })
            .waitFor();
    }
    for (const id of ["flag", "constant"])
        if (actual.groupings.some((g) => g.id === id))
            assert.equal(await group.locator(`option[value="${id}"]`).isDisabled(), true);
    const supported = actual.groupings.find((g) => g.id === "source");
    assert.ok(supported);
    await group.selectOption("source");
    const slice = supported.slices.find((s) => s.kind === "category" && s.value === "app");
    const matches = new Set(
        actual.scores
            .filter((s) => s.conceptId === delivery.id && s.score === 1)
            .map((s) => s.documentId),
    );
    const cellCount = actual.documents.filter(
        (d) => d.metadata.source === "app" && matches.has(d.id),
    ).length;
    await page
        .getByRole("link", {
            name: `Delivery, ${slice.label}: ${cellCount} matching documents`,
            exact: true,
        })
        .click();
    await page.waitForURL(/\/concepts\//);
    assert.equal(new URL(page.url()).searchParams.get("slice"), slice.id);
    await page.getByRole("heading", { name: "Delivery", exact: true }).waitFor();
    await page.getByText(delivery.description, { exact: true }).waitFor();
    const readsBefore = (await json(`${backend}/__test__/results/reads`)).reads;
    await page.getByLabel("Dataset slice", { exact: true }).selectOption("all");
    const table = page.getByRole("region", { name: "Document scores table", exact: true });
    assert.equal(await table.getByRole("button", { name: /View document / }).count(), 5);
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await page.getByText("Showing 6–8 of 8 documents", { exact: true }).waitFor();
    await page.getByLabel("Search documents", { exact: true }).fill("review 0");
    await page.getByRole("button", { name: "View document doc / review 0", exact: true }).click();
    const modal = page.getByRole("dialog");
    await modal.waitFor();
    assert.match(
        await modal.locator('section[aria-labelledby="document-text-heading"]').innerText(),
        /Delivery café <script>not HTML<\/script> 0\nSecond line/,
    );
    assert.match(await modal.innerText(), /1\.00/);
    assert.equal(await modal.locator("script,img").count(), 0);
    await page.goBack();
    await modal.waitFor({ state: "hidden" });
    await page.goForward();
    await modal.waitFor();
    assert.equal((await json(`${backend}/__test__/results/reads`)).reads, readsBefore);
    await page.reload();
    await modal.waitFor();
    await page.getByRole("button", { name: "Close Document Details", exact: true }).click();
    assert.equal(new URL(page.url()).searchParams.get("q"), "review 0");
    await page.getByLabel("Search documents", { exact: true }).fill("");
    await page.getByRole("tab", { name: "Non-matches", exact: true }).click();
    await page.getByRole("button", { name: "View document doc / review 8", exact: true }).click();
    await modal.getByText("0.00", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Close Document Details", exact: true }).click();
    await page.getByRole("tab", { name: "Unscored", exact: true }).click();
    await page.getByRole("button", { name: "View document doc / review 9", exact: true }).click();
    await modal.getByText("Unavailable", { exact: true }).first().waitFor();
    await page.getByRole("button", { name: "Close Document Details", exact: true }).click();
    const detailUrl = page.url();
    await page.goto(`${detailUrl}&document=missing`);
    await modal.getByText("Document unavailable", { exact: true }).waitFor();
    await page.goto(`${resultsUrl}/concepts/missing`);
    await page.getByRole("heading", { name: "Concept not found", exact: true }).waitFor();
    await page.goto(resultsUrl);
    await page.reload();
    await page.getByRole("heading", { name: "Concept Explorer", exact: true }).waitFor();
    // Controlled frontend transport failure: synchronous guard and no error download.
    let blockedExports = 0,
        unexpectedDownloads = 0;
    const observed = () => unexpectedDownloads++;
    page.on("download", observed);
    const exportPattern = `**/api/projects/${projectId}/runs/${runId}/export?format=csv`;
    await page.route(exportPattern, async (route) => {
        blockedExports++;
        await new Promise((resolve) => setTimeout(resolve, 200));
        await route.fulfill({ status: 503, json: { detail: "unsafe" } });
    });
    await page.getByRole("button", { name: "Export CSV", exact: true }).evaluate((button) => {
        button.click();
        button.click();
    });
    await page.getByText(/Export failed\. Check the backend/).waitFor();
    assert.equal(blockedExports, 1);
    assert.equal(unexpectedDownloads, 0);
    await page.unroute(exportPattern);
    page.off("download", observed);
    // Scoped bytes and actual UI downloads must match native backend exports.
    for (const format of ["csv", "json"]) {
        const original = await page.request.get(`${backend}/runs/${runId}/export?format=${format}`);
        const forwarded = await page.request.get(`${scoped}/export?format=${format}`);
        assert.equal(original.status(), 200);
        if (format === "csv") assert.match(await original.text(), /Delivery,/);
        assert.equal(forwarded.status(), 200);
        assert.equal((await forwarded.body()).equals(await original.body()), true);
        assert.equal(
            forwarded.headers()["content-disposition"],
            original.headers()["content-disposition"],
        );
        const downloadPromise = page.waitForEvent("download");
        await page
            .getByRole("button", { name: `Export ${format.toUpperCase()}`, exact: true })
            .click();
        const download = await downloadPromise;
        assert.equal(download.suggestedFilename(), `run-${runId}.${format}`);
        const stream = await download.createReadStream(),
            chunks = [];
        for await (const chunk of stream) chunks.push(chunk);
        assert.equal(Buffer.concat(chunks).equals(await original.body()), true);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
        false,
    );
    await page.getByRole("link", { name: /Delivery: 8 matching/ }).click();
    await page.getByRole("tab", { name: "Unscored", exact: true }).click();
    assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
        false,
    );
    await page.setViewportSize({ width: 1440, height: 1000 });
    // Actual B10 edge fixtures are persisted in the isolated session, not browser responses.
    await page.request.post(`${backend}/__test__/results/${runId}?mode=unicode`);
    const unicodeResults = await json(`${backend}/runs/${runId}/results`);
    assert.equal(unicodeResults.documents[0].id, "doc / café 0");
    await page.goto(
        `${resultsUrl}/concepts/${delivery.id}?document=${encodeURIComponent("doc / café 0")}`,
    );
    await modal.getByText("doc / café 0", { exact: true }).waitFor();
    const unicodeCsv = await page.request.get(`${backend}/runs/${runId}/export?format=csv`);
    // Record the acknowledged library defect without manufacturing repaired data.
    const unicodeCsvHeaderOnly = (await unicodeCsv.text()).trim().split("\n").length === 1;
    await page.request.post(`${backend}/__test__/results/${runId}?mode=restore`);
    await page.request.post(`${backend}/__test__/results/${runId}?mode=unscored`);
    await page.goto(`${resultsUrl}/concepts/${delivery.id}?view=unscored`);
    await page.getByText("12 unscored documents", { exact: true }).waitFor();
    await page.goto(resultsUrl);
    await page.getByText(/No successful scores/).waitFor();
    await page.getByRole("button", { name: "Export JSON", exact: true }).click();
    await page.getByText(/Export failed\. Check the backend/).waitFor();
    await page.request.post(`${backend}/__test__/results/${runId}?mode=duplicate`);
    await page.reload();
    await page.getByRole("heading", { name: "Unable to load results", exact: true }).waitFor();
    assert.match(await page.locator("main").innerText(), /duplicate document IDs/);
    await page.request.post(`${backend}/__test__/results/${runId}?mode=empty`);
    await page.reload();
    await page.getByRole("heading", { name: "No concepts to explore", exact: true }).waitFor();
    await page.request.post(`${backend}/__test__/results/${runId}?mode=restore`);
    await page.request.post(`${backend}/__test__/results/availability?fail=true`);
    await page.reload();
    await page.getByRole("heading", { name: "Unable to load results", exact: true }).waitFor();
    assert.doesNotMatch(await page.locator("main").innerText(), /private-synthetic|session.pkl/);
    assert.doesNotMatch(
        await (await page.request.get(resultsUrl)).text(),
        /private-synthetic|session.pkl/,
    );
    await page.request.post(`${backend}/__test__/results/availability?fail=false`);
    await page.getByRole("button", { name: "Reload results", exact: true }).click();
    await page.getByRole("heading", { name: "Concept Explorer", exact: true }).waitFor();
    const mismatch = await page.request.get(
        `${baseUrl}/api/projects/unrelated/runs/${runId}/export?format=csv`,
    );
    assert.equal(mismatch.status(), 404);
    await page.locator(`a[href="/projects/${projectId}"]`).first().click();
    await page.waitForURL(projectUrl);
    await page.getByRole("link", { name: "View Results", exact: true }).click();
    await page.waitForURL(resultsUrl);
    await page.getByRole("heading", { name: "Concept Explorer", exact: true }).waitFor();
    return {
        passed: true,
        actualFastAPI: true,
        projectId,
        runId,
        documents: actual.documents.length,
        concepts: actual.concepts.length,
        downloads: ["csv", "json"],
        unicodeCsvHeaderOnly,
        persistedEdgeFixtures: ["absent scores", "duplicate IDs", "empty concepts"],
        controlledBackendError: true,
        modalRefreshBackForward: true,
        desktopMobile: true,
    };
}
