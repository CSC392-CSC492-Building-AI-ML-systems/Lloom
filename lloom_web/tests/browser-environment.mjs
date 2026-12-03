import assert from "node:assert/strict";

// Run against a fresh --environment or --developer settings_backend.py process.
export async function verifyEnvironment(
    page,
    baseUrl = "http://localhost:3001",
    developer = false,
) {
    await page.goto(`${baseUrl}/settings/models`);
    await page.getByText("Developer environment configuration active.", { exact: true }).waitFor();
    const before = await (await page.request.get(`${baseUrl}/api/settings/models`)).json();
    const key = page.getByLabel("API Key", { exact: true });
    const save = page.getByRole("button", { name: "Save Settings", exact: true });
    const testRequest = page.waitForRequest((request) =>
        request.url().endsWith("/api/settings/models/test"),
    );
    await page.getByRole("button", { name: "Test Connection", exact: true }).click();
    assert.equal((await testRequest).postData(), null);
    await page
        .getByText("Connection successful. This does not save settings.", { exact: true })
        .waitFor();
    if (developer) {
        assert.equal(await save.isDisabled(), true);
        await page.getByRole("button", { name: "Configure OpenAI instead", exact: true }).click();
        await key.fill("dummy-discard");
        await page
            .getByRole("button", { name: "Return to effective configuration", exact: true })
            .click();
        assert.equal(await save.isDisabled(), true);
        assert.equal(await key.inputValue(), "");
    } else {
        await page.getByLabel("Default Model", { exact: true }).selectOption("gpt-4o");
        await save.click();
        await page
            .getByText(
                "Enter an API key. A blank key can only preserve a previously saved UI key.",
                { exact: true },
            )
            .first()
            .waitFor();
        assert.equal(
            await page.getByLabel("Default Model", { exact: true }).inputValue(),
            "gpt-4o",
        );
    }
    assert.deepEqual(
        await (await page.request.get(`${baseUrl}/api/settings/models`)).json(),
        before,
    );
    return { passed: true, configuration: developer ? "developer" : "environment" };
}
