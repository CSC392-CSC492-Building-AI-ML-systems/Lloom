// Reusable with an existing Playwright Page; no Playwright test framework needed.
import assert from "node:assert/strict";

export async function verifySettings(page, baseUrl = "http://localhost:3000") {
    const endpoint = "**/api/settings/models";
    let metadata = { provider: "openai", model: "default", hasKey: false, credentialSource: "none" };
    let loadFails = false,
        saveFails = false,
        testFails = false;
    let saves = 0,
        probes = [];
    await page.route(endpoint, async (route) => {
        if (route.request().method() === "GET") {
            const requestedMetadata = { ...metadata };
            await new Promise((resolve) => setTimeout(resolve, 120));
            return route.fulfill({
                status: loadFails ? 502 : 200,
                json: loadFails ? { detail: "unsafe-dummy-secret" } : requestedMetadata,
            });
        }
        saves++;
        const body = route.request().postDataJSON();
        await new Promise((resolve) => setTimeout(resolve, 180));
        if (saveFails)
            return route.fulfill({
                status: 400,
                json: {
                    detail: "Enter an API key. A blank key can only preserve a previously saved UI key.",
                },
            });
        metadata = { provider: "openai", model: body.model, hasKey: true, credentialSource: "saved" };
        return route.fulfill({ json: metadata });
    });
    await page.route("**/api/settings/models/test", async (route) => {
        probes.push(route.request().postData());
        await new Promise((resolve) => setTimeout(resolve, 200));
        return route.fulfill({
            json: testFails
                ? { ok: false, error: "unsafe-dummy-secret" }
                : { ok: true, error: null },
        });
    });
    const key = page.getByLabel("API Key", { exact: true });
    const save = page.getByRole("button", { name: "Save Settings", exact: true });
    const probe = page.getByRole("button", { name: "Test Connection", exact: true });
    await page.goto(`${baseUrl}/settings/models`);
    await page.getByText("No credential configured.", { exact: true }).waitFor();
    assert.equal(await key.inputValue(), "");
    await save.click();
    await page.getByText("Enter an API key.", { exact: true }).waitFor();
    assert.equal(saves, 0);
    await key.fill("dummy-only");
    await probe.click();
    assert.equal(await save.isDisabled(), true);
    await page
        .getByText("Connection successful. This does not save settings.", { exact: true })
        .waitFor();
    assert.equal(JSON.parse(probes.at(-1)).apiKey, "dummy-only");
    assert.equal(saves, 0);
    await page.getByLabel("Default Model", { exact: true }).selectOption("gpt-4o");
    assert.equal(
        await page
            .getByText("Connection successful. This does not save settings.", { exact: true })
            .count(),
        0,
    );
    await page.getByRole("button", { name: "Show API key", exact: true }).click();
    await save.click();
    // Synthetic repeated submits also exercise the synchronous guard, before rendering.
    await page.locator("form").evaluate((form) => {
        form.requestSubmit();
        form.requestSubmit();
    });
    await page.getByText("Settings saved.", { exact: true }).waitFor();
    assert.equal(saves, 1);
    assert.equal(await key.inputValue(), "");
    assert.equal(await key.getAttribute("type"), "password");
    await probe.click();
    await page
        .getByText("Connection successful. This does not save settings.", { exact: true })
        .waitFor();
    assert.equal(probes.at(-1), null);
    // A failed save retains edits, and does not erase or imply saving a successful test.
    await key.fill("dummy-retry");
    await probe.click();
    await page
        .getByText("Connection successful. This does not save settings.", { exact: true })
        .waitFor();
    saveFails = true;
    await save.click();
    await page
        .getByText("Enter an API key. A blank key can only preserve a previously saved UI key.", {
            exact: true,
        })
        .first()
        .waitFor();
    assert.equal(await key.inputValue(), "dummy-retry");
    saveFails = false;
    await save.click();
    await page.getByText("Settings saved.", { exact: true }).waitFor();
    // Developer fields are read-only and switching/restoring never saves.
    metadata = {
        provider: "other",
        model: "arbitrary-local-model",
        hasKey: true,
        credentialSource: "development",
        baseUrl: "http://localhost:9999/v1/",
    };
    await page.reload();
    await page.getByRole("button", { name: "Configure OpenAI instead", exact: true }).waitFor();
    assert.equal(await save.isDisabled(), true);
    assert.equal(await key.isDisabled(), true);
    await probe.click();
    await page
        .getByText("Connection successful. This does not save settings.", { exact: true })
        .waitFor();
    assert.equal(probes.at(-1), null);
    const before = saves;
    await page.getByRole("button", { name: "Configure OpenAI instead", exact: true }).click();
    await key.fill("dummy-discard");
    await page
        .getByRole("button", { name: "Return to effective configuration", exact: true })
        .click();
    assert.equal(saves, before);
    assert.equal(await key.inputValue(), "");
    assert.equal(
        await page.getByLabel("Default Model", { exact: true }).inputValue(),
        "arbitrary-local-model",
    );
    // Untrusted errors cannot echo provider secrets; GET failure has a usable retry.
    testFails = true;
    await probe.click();
    await page
        .getByText(
            "Unable to load or save model settings. Check the backend configuration and try again.",
            { exact: true },
        )
        .waitFor();
    assert.doesNotMatch(await page.locator("main").innerText(), /unsafe-dummy-secret/);
    loadFails = true;
    await page.reload();
    await page.getByRole("button", { name: "Retry", exact: true }).waitFor();
    assert.equal(await save.isDisabled(), true);
    loadFails = false;
    await page.getByRole("button", { name: "Retry", exact: true }).click();
    await page.getByRole("button", { name: "Configure OpenAI instead", exact: true }).waitFor();
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
        false,
    );
    assert.equal(
        await page.evaluate(() =>
            JSON.stringify({ ...localStorage, ...sessionStorage }).includes("dummy-"),
        ),
        false,
    );
    await page.setViewportSize({ width: 1440, height: 1000 });
    // Leave during retrieval, then return to a different effective configuration.
    // The old request must not restore stale metadata or developer-edit mode.
    metadata = { provider: "openai", model: "gpt-4o", hasKey: true, credentialSource: "saved" };
    await page.goto(`${baseUrl}/settings/models`);
    await page.getByRole("heading", { name: "Model Configuration", exact: true }).waitFor();
    await page.locator('header a[href="/"]').click();
    await page.waitForURL(`${baseUrl}/`);
    metadata = { provider: "openai", model: "gpt-4", hasKey: false, credentialSource: "none" };
    await page.getByRole("button", { name: "Profile", exact: true }).click();
    await page.getByRole("link", { name: "API & Model Settings", exact: true }).click();
    await page.getByText("No credential configured.", { exact: true }).waitFor();
    assert.equal(await page.getByLabel("Default Model", { exact: true }).inputValue(), "gpt-4");
    const legacySaves = saves;
    assert.equal(
        await page
            .getByRole("option", { name: "gpt-4 (saved legacy model)", exact: true })
            .isDisabled(),
        true,
    );
    await save.click();
    await page.getByText("Select a supported model.", { exact: true }).waitFor();
    assert.equal(saves, legacySaves);
    assert.equal(await page.getByLabel("Default Model", { exact: true }).inputValue(), "gpt-4");
    await page.unroute(endpoint);
    await page.unroute("**/api/settings/models/test");
    return {
        passed: true,
        saves,
        probes: probes.length,
        modes: ["unconfigured", "saved", "developer", "errors", "mobile"],
    };
}
