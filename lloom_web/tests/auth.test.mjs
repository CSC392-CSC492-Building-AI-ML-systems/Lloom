import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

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
