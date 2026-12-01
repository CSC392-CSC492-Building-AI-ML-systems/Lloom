import assert from "node:assert/strict";

const baseUrl = process.env.LLOOM_SMOKE_URL || "http://localhost:3000";
const origin = new URL(baseUrl).origin;
const cookies = new Map();

function updateCookies(response) {
    for (const header of response.headers.getSetCookie()) {
        const [pair, ...attributes] = header.split(";");
        const separator = pair.indexOf("=");
        const name = pair.slice(0, separator);
        const value = pair.slice(separator + 1);
        const maxAge = attributes.find((attribute) => attribute.trim().toLowerCase().startsWith("max-age="));
        if (maxAge?.trim() === "Max-Age=0" || !value) cookies.delete(name);
        else cookies.set(name, value);
    }
}

async function request(path, init = {}) {
    const headers = new Headers(init.headers);
    if (cookies.size) headers.set("Cookie", [...cookies].map(([name, value]) => `${name}=${value}`).join("; "));
    if (init.method && init.method !== "GET") headers.set("Origin", origin);
    const response = await fetch(new URL(path, baseUrl), { ...init, headers, redirect: "manual" });
    updateCookies(response);
    return response;
}

async function signIn() {
    const start = await request("/api/auth/development/start");
    assert.equal(start.status, 200, "development login start should succeed");
    const { state } = await start.json();
    const finish = await request("/api/auth/development/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ state }),
    });
    const finishBody = await finish.text();
    assert.equal(finish.status, 200, `development login callback should succeed: ${finishBody}`);
    const profile = await request("/api/auth/me");
    assert.equal(profile.status, 200);
    return (await profile.json()).id;
}

const firstId = await signIn();
const accountPage = await request("/settings/account");
assert.equal(accountPage.status, 200);
const accountHtml = await accountPage.text();
assert.match(accountHtml, /Account Settings/);
assert.match(accountHtml, /This does not delete your Google account/);

const initialSettings = await (await request("/api/settings/models")).json();
assert.equal(initialSettings.credentialSource, "none");

const form = new FormData();
form.set("name", "W7 account smoke project");
form.set("description", "Isolated Docker smoke data");
form.append("files", new Blob(["id,text\n1,smoke test\n"], { type: "text/csv" }), "smoke.csv");
const projectResponse = await request("/api/projects", { method: "POST", body: form });
assert.equal(projectResponse.status, 201);
const project = await projectResponse.json();

const save = await request("/api/settings/models", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ provider: "openai", model: "default", apiKey: "synthetic-smoke-key" }),
});
assert.equal(save.status, 200);
assert.equal((await save.json()).credentialSource, "saved");
const settingsPageAfterSave = await request("/settings/account");
assert.doesNotMatch(await settingsPageAfterSave.text(), /synthetic-smoke-key/);

const removeCredential = await request("/api/settings/models", { method: "DELETE" });
assert.equal(removeCredential.status, 204);
assert.equal((await (await request("/api/settings/models")).json()).credentialSource, "none");
const projectsBeforeDelete = await request(`/projects/${project.id}`);
assert.equal(projectsBeforeDelete.status, 200);
assert.match(await projectsBeforeDelete.text(), /W7 account smoke project/);

const deleteAccount = await request("/api/auth/account", { method: "DELETE" });
assert.equal(deleteAccount.status, 204);
assert.equal(cookies.has("lloom_session"), false);
assert.equal(cookies.has("lloom_csrf"), false);
assert.equal((await request("/api/auth/me")).status, 401);

const secondId = await signIn();
assert.notEqual(secondId, firstId);
const staleProjectPage = await request(`/projects/${project.id}`);
assert.equal(staleProjectPage.status, 200);
assert.doesNotMatch(await staleProjectPage.text(), /W7 account smoke project/);
assert.equal((await (await request("/api/settings/models")).json()).credentialSource, "none");
console.log("W7 Docker account smoke passed: profile page, credential removal, project preservation, account deletion, session revocation, and fresh re-registration.");
