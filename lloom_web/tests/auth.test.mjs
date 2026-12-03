import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { sourceLoader } from "./load-source.mjs";

test("protected project routes fall back to the root dashboard after sign-in", () => {
    const layout = fs.readFileSync(new URL("../src/app/projects/layout.tsx", import.meta.url), "utf8");
    assert.match(layout, /requireUser\("\/"\)/);
    assert.doesNotMatch(layout, /requireUser\("\/projects"\)/);
});

test("login page uses both dashboard theme-aware logo variants", () => {
    const page = fs.readFileSync(new URL("../src/app/login/page.tsx", import.meta.url), "utf8");
    assert.match(page, /src="\/lloom-logo\.svg"[\s\S]*className="logo-light/);
    assert.match(page, /src="\/lloom-logo-dark\.svg"[\s\S]*className="logo-dark/);
});

test("account settings require typed confirmation and distinguish LLooM from Google deletion", () => {
    const page = fs.readFileSync(new URL("../src/app/settings/account/AccountSettingsForm.tsx", import.meta.url), "utf8");
    assert.match(page, /DELETE MY ACCOUNT/);
    assert.match(page, /This does not delete your Google account/);
    assert.match(page, /pending or running/);
    assert.match(page, /router\.replace\("\/login\?account_deleted=1"\)/);
    assert.match(page, /isGoogleAccount \? "Google account" : "Development account"/);
    assert.match(page, /isGoogleAccount[\s\S]*Verified by Google[\s\S]*Not applicable/);
    const menu = fs.readFileSync(new URL("../src/components/ProfileMenu.tsx", import.meta.url), "utf8");
    assert.match(menu, /href: "\/settings\/account"/);
});

test("account deletion proxy forwards auth cookies and relays cleared cookies", async (t) => {
    process.env.LLOOM_API_BASE_URL = "http://api.test";
    process.env.APP_ORIGIN = "http://localhost:3000";
    let call;
    t.mock.method(globalThis, "fetch", async (url, init) => {
        call = { url: String(url), init };
        const headers = new Headers();
        headers.append("Set-Cookie", "lloom_session=; Max-Age=0; Path=/; HttpOnly; SameSite=lax");
        headers.append("Set-Cookie", "lloom_csrf=; Max-Age=0; Path=/; HttpOnly; SameSite=lax");
        return new Response(null, { status: 204, headers });
    });
    const route = sourceLoader()("app/api/auth/[...authPath]/route.ts");
    const request = new Request("http://localhost:3000/api/auth/account", {
        method: "DELETE",
        headers: { Cookie: "lloom_session=session-value; lloom_csrf=csrf-value; unrelated=x", Origin: "http://localhost:3000" },
    });
    const response = await route.DELETE(request, { params: Promise.resolve({ authPath: ["account"] }) });
    assert.equal(call.url, "http://api.test/auth/account");
    assert.equal(call.init.method, "DELETE");
    assert.equal(call.init.headers.get("cookie"), "lloom_session=session-value; lloom_csrf=csrf-value");
    assert.equal(response.status, 204);
    assert.match(response.headers.get("set-cookie") || "", /Max-Age=0/);
});
