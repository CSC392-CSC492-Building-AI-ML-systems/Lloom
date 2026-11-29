import assert from "node:assert/strict";

export async function verifyFixtureExecution(page, baseUrl = "http://localhost:3001") {
    let mutations = 0;
    const observe = (request) => {
        if (request.method() === "POST" && /\/api\/projects\/.*\/runs/.test(request.url()))
            mutations++;
    };
    page.on("request", observe);
    try {
        await page.goto(`${baseUrl}/projects/1/runs/demo-failure/progress`);
        await page
            .getByRole("heading", { name: "Run Failed", exact: true })
            .waitFor({ timeout: 45000 });
        await page.getByRole("button", { name: "Retry", exact: true }).click();
        await page.getByRole("button", { name: "Confirm Retry", exact: true }).click();
        await page.getByRole("button", { name: "Cancel Run", exact: true }).click();
        await page.getByRole("heading", { name: "Run Cancelled", exact: true }).waitFor();
        await page.getByRole("button", { name: "Retry", exact: true }).click();
        await page.getByRole("button", { name: "Confirm Retry", exact: true }).click();
        await page
            .getByRole("heading", { name: "Run Failed", exact: true })
            .waitFor({ timeout: 45000 });
        await page.goto(`${baseUrl}/projects/1/runs/demo-success/progress`);
        await page
            .getByRole("heading", { name: "Run Completed", exact: true })
            .waitFor({ timeout: 45000 });
        await page.getByRole("button", { name: "View Completed Results", exact: true }).click();
        await page.waitForURL(/\/results$/);
        assert.equal(mutations, 0);
        return {
            passed: true,
            fixtureOnly: true,
            simulatedFailureCancelRetryCompletionResults: true,
        };
    } finally {
        page.off("request", observe);
    }
}
