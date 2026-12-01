import assert from "node:assert/strict";

// The test backend accepts only dummy-only as its expected provider credential.
export async function verifyPersistence(page, baseUrl = "http://localhost:3001", saveFirst = true) {
    await page.goto(`${baseUrl}/settings/models`);
    await page.getByText(/^(No credential configured|Saved credential configured)\.$/).waitFor();
    const key = page.getByLabel("API Key", { exact: true });
    const model = page.getByLabel("Default Model", { exact: true });
    const save = page.getByRole("button", { name: "Save Settings", exact: true });
    async function probe(bodyless) {
        assert.equal(await key.inputValue(), "");
        const request = page.waitForRequest((r) => r.url().endsWith("/api/settings/models/test"));
        await page.getByRole("button", { name: "Test Connection", exact: true }).click();
        const sent = await request;
        if (bodyless) assert.equal(sent.postData(), null);
        else assert.equal(sent.postDataJSON().apiKey, "");
        await page
            .getByText("Connection successful. This does not save settings.", { exact: true })
            .waitFor();
    }
    if (saveFirst) {
        await key.fill("dummy-only");
        await model.selectOption("gpt-4o-mini");
        await save.click();
        await page.getByText("Settings saved.", { exact: true }).waitFor();
    } else {
        // No save here: success must come from the previous process's database.
        await page.getByText("Saved credential configured.", { exact: true }).waitFor();
    }
    await probe(true);
    await page.locator('header a[href="/"]').click();
    await page.waitForURL(`${baseUrl}/`);
    await page.getByRole("button", { name: "Profile", exact: true }).click();
    await page.getByRole("link", { name: "API & Model Settings", exact: true }).click();
    await page.getByText("Saved credential configured.", { exact: true }).waitFor();
    await probe(true);
    await page.reload();
    await page.getByText("Saved credential configured.", { exact: true }).waitFor();
    await probe(true);
    await model.selectOption((await model.inputValue()) === "gpt-4o" ? "gpt-4o-mini" : "gpt-4o");
    await probe(false);
    await save.click();
    await page.getByText("Settings saved.", { exact: true }).waitFor();
    await probe(true);
    return {
        passed: true,
        phase: saveFirst ? "save-navigate-reload" : "after-backend-restart",
        expectedDummyCredential: true,
    };
}
