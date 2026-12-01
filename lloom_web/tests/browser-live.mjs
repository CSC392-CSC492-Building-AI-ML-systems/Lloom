import assert from "node:assert/strict";

// Only run against tests/settings_backend.py and a frontend pointed at port 8001.
export async function verifyLive(page, baseUrl = "http://localhost:3001") {
    await page.goto(`${baseUrl}/settings/models`);
    await page.getByText(/^(No credential configured|Saved credential configured)\.$/).waitFor();
    const before = await (await page.request.get(`${baseUrl}/api/settings/models`)).json();
    const key = page.getByLabel("API Key", { exact: true });
    await key.fill("dummy-only");
    await page.getByLabel("Default Model", { exact: true }).selectOption("gpt-4o-mini");
    await page.getByRole("button", { name: "Test Connection", exact: true }).click();
    await page
        .getByText("Connection successful. This does not save settings.", { exact: true })
        .waitFor();
    assert.deepEqual(
        await (await page.request.get(`${baseUrl}/api/settings/models`)).json(),
        before,
    );
    await page.getByRole("button", { name: "Save Settings", exact: true }).click();
    await page.getByText("Settings saved.", { exact: true }).waitFor();
    assert.equal(await key.inputValue(), "");
    await page.getByLabel("Default Model", { exact: true }).selectOption("gpt-4o");
    await page.getByRole("button", { name: "Save Settings", exact: true }).click();
    await page.getByText("Settings saved.", { exact: true }).waitFor();
    await page.reload();
    await page.getByText("Saved credential configured.", { exact: true }).waitFor();
    assert.equal(await page.getByLabel("Default Model", { exact: true }).inputValue(), "gpt-4o");
    await key.fill("dummy-rejected");
    await page.getByRole("button", { name: "Test Connection", exact: true }).click();
    await page
        .getByText(
            "The connection test failed. Check the model, credentials and provider configuration.",
            { exact: true },
        )
        .waitFor();
    assert.equal(await key.inputValue(), "dummy-rejected");

    // Change persisted settings outside this mounted form, then return by Next links.
    await page.request.put(`${baseUrl}/api/settings/models`, {
        data: { provider: "openai", model: "gpt-4o-mini", apiKey: "dummy-only" },
    });
    await page.locator('header a[href="/"]').click();
    await page.waitForURL(`${baseUrl}/`);
    await page.getByRole("button", { name: "Profile", exact: true }).click();
    await page.getByRole("link", { name: "API & Model Settings", exact: true }).click();
    await page.getByText("Saved credential configured.", { exact: true }).waitFor();
    assert.equal(
        await page.getByLabel("Default Model", { exact: true }).inputValue(),
        "gpt-4o-mini",
    );
    assert.equal(await key.inputValue(), "");

    await page.locator('header a[href="/"]').click();
    await page.getByRole("link", { name: /New project/i }).click();
    const name = "Phase 2.3 isolated browser regression";
    await page.getByLabel("Project name *", { exact: true }).fill(name);
    await page
        .getByLabel("Description (optional)", { exact: true })
        .fill("Temporary database only");
    await page.getByLabel("Select dataset files (required)", { exact: true }).setInputFiles([
        {
            name: "reviews.csv",
            mimeType: "text/csv",
            buffer: Buffer.from('id,text\n1,"Delivery, excellent"\n2,Great food\n'),
        },
        {
            name: "reviews.json",
            mimeType: "application/json",
            buffer: Buffer.from(
                JSON.stringify([
                    { id: 1, text: "Fresh food" },
                    { id: 2, text: "Helpful staff" },
                ]),
            ),
        },
    ]);
    await page.getByRole("button", { name: "Create Project", exact: true }).click();
    await page.waitForURL(/\/projects\/[a-f0-9-]+$/);
    const projectUrl = page.url();
    await page.getByRole("heading", { name, exact: true }).waitFor();
    assert.equal(
        await page.getByRole("button", { name: "+ Add Dataset", exact: true }).isDisabled(),
        true,
    );
    await page.reload();
    await page.getByRole("heading", { name, exact: true }).waitFor();
    await page.locator('header a[href="/"]').click();
    await page.getByRole("link").filter({ hasText: name }).first().click();
    await page.waitForURL(projectUrl);
    assert.equal(page.url(), projectUrl);
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
        false,
    );
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto(`${baseUrl}/projects/1`);
    await page.getByRole("button", { name: "+ Add Dataset", exact: true }).click();
    await page.getByRole("dialog").waitFor();
    await page.getByRole("button", { name: "Close Add Dataset", exact: true }).click();
    await page.goto(`${baseUrl}/projects/1/runs/new/review?draft=run-3`);
    await page.getByText("~$0.42", { exact: true }).waitFor();
    await page.goto(`${baseUrl}/projects/1/runs/run-1/results`);
    await page.getByText("Not available", { exact: true }).first().waitFor();
    return {
        passed: true,
        projectUrl,
        datasets: ["reviews.csv", "reviews.json"],
        providerCalls: "mocked",
    };
}
