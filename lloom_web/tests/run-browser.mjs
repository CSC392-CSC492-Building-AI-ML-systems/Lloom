// Uses an existing Playwright installation; no test framework or browser download.
import { createRequire } from "node:module";
import { verifySettings } from "./browser-settings.mjs";
import { verifyLive } from "./browser-live.mjs";
import { verifyEnvironment } from "./browser-environment.mjs";
import { verifyRestart } from "./restart-backend.mjs";
import { verifyDrafts } from "./browser-drafts.mjs";
import { verifyExecution } from "./browser-execution.mjs";
import { verifyFixtureExecution } from "./browser-fixture-execution.mjs";
import { verifyResults } from "./browser-results.mjs";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const browser = await chromium.launch({
    headless: true,
    ...(process.env.PLAYWRIGHT_EXECUTABLE
        ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE }
        : {}),
});
try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    const baseUrl = process.env.LLOOM_BROWSER_URL || "http://localhost:3001";
    const result = process.argv.includes("--results")
        ? await verifyResults(page, baseUrl)
        : process.argv.includes("--fixtures")
          ? await verifyFixtureExecution(page, baseUrl)
          : process.argv.includes("--execution")
            ? await verifyExecution(page, baseUrl)
            : process.argv.includes("--drafts")
              ? await verifyDrafts(page, baseUrl)
              : process.argv.includes("--persistence")
                ? await verifyRestart(page, baseUrl)
                : process.argv.includes("--environment") || process.argv.includes("--developer")
                  ? await verifyEnvironment(page, baseUrl, process.argv.includes("--developer"))
                  : await (process.argv.includes("--live") ? verifyLive : verifySettings)(
                        page,
                        baseUrl,
                    );
    console.log(JSON.stringify(result));
} finally {
    await browser.close();
}
