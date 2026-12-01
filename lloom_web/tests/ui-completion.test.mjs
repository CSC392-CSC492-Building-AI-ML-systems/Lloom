import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { sourceLoader } from "./load-source.mjs";

const projects = [
    {
        id: "a",
        name: "Alpha",
        description: "First feedback set",
        created: "2026-01-01",
        lastOpened: "2026-01-03",
    },
    {
        id: "b",
        name: "Beta",
        description: "Customer Retention",
        created: "2026-01-02",
        lastOpened: "2026-01-02",
    },
    {
        id: "c",
        name: "Gamma",
        description: "Another set",
        created: "2026-01-03",
        lastOpened: "2026-01-01",
    },
];

test("project search matches names and descriptions case-insensitively and keeps ordering", () => {
    const { filterProjects } = sourceLoader()("lib/project-search.ts");
    assert.deepEqual(filterProjects(projects, "ALP"), [projects[0]]);
    assert.deepEqual(filterProjects(projects, "retention"), [projects[1]]);
    assert.deepEqual(filterProjects(projects, "  \t "), projects);
    assert.deepEqual(filterProjects(projects, "no match"), []);
});

test("dashboard search is shared across header controls and project list; unsupported actions are absent", () => {
    const controls = fs.readFileSync(
        new URL("../src/components/HeaderControls.tsx", import.meta.url),
        "utf8",
    );
    const dashboard = fs.readFileSync(
        new URL("../src/components/ProjectSearchProvider.tsx", import.meta.url),
        "utf8",
    );
    const actions = fs.readFileSync(
        new URL("../src/components/ProjectActions.tsx", import.meta.url),
        "utf8",
    );
    const projectList = fs.readFileSync(
        new URL("../src/components/RecentProjects.tsx", import.meta.url),
        "utf8",
    );
    const modelForm = fs.readFileSync(
        new URL("../src/app/settings/models/ModelSettingsForm.tsx", import.meta.url),
        "utf8",
    );
    assert.match(controls, /Search projects/);
    assert.match(controls, /mobileSearchOpen/);
    assert.match(dashboard, /searchQuery=\{query\}/);
    assert.match(dashboard, /onSearchChange=\{setQuery\}/);
    assert.match(actions, /New project/);
    assert.doesNotMatch(actions, /Open project|Import project/);
    assert.match(projectList, /getProjects\(\)/);
    assert.doesNotMatch(projectList, /fixtures/);
    assert.doesNotMatch(modelForm, /advanced-panel|Advanced settings are not implemented/);
});

test("outlier links preserve grouping and slice in query state", () => {
    const { outlierHref } = sourceLoader()(
        "app/projects/[projectId]/runs/[runId]/results/results-navigation.ts",
    );
    const href = outlierHref("project one", "run/1", "source", "category:app");
    const url = new URL(href, "https://local.test");
    assert.equal(url.pathname, "/projects/project%20one/runs/run%2F1/results");
    assert.equal(url.searchParams.get("groupBy"), "source");
    assert.equal(url.searchParams.get("slice"), "category:app");
    assert.equal(url.searchParams.get("outliers"), "1");
});

test("outliers require complete scores and no match; partial scores stay unclassified", () => {
    const { getConceptCounts } = sourceLoader()("lib/results/selectors.ts");
    const results = {
        matchThreshold: 1,
        concepts: ["x", "y"].map((id) => ({ id, name: id })),
        documents: ["complete", "partial", "matched"].map((id) => ({ id, text: id, metadata: {} })),
        scores: [
            { conceptId: "x", documentId: "complete", score: 0 },
            { conceptId: "y", documentId: "complete", score: 0.5 },
            { conceptId: "x", documentId: "partial", score: 0 },
            { conceptId: "x", documentId: "matched", score: 1 },
            { conceptId: "y", documentId: "matched", score: 0 },
        ],
    };
    assert.deepEqual([...getConceptCounts(results).at(-1).documentIds], ["complete"]);
});

test("outlier details reuse document details without concept rationale or editable concept affordances", () => {
    const outliers = fs.readFileSync(
        new URL(
            "../src/app/projects/[projectId]/runs/[runId]/results/OutlierDetails.tsx",
            import.meta.url,
        ),
        "utf8",
    );
    const details = fs.readFileSync(
        new URL(
            "../src/app/projects/[projectId]/runs/[runId]/results/concepts/[conceptId]/DocumentDetails.tsx",
            import.meta.url,
        ),
        "utf8",
    );
    assert.match(outliers, /Outlier Details/);
    assert.match(outliers, /DocumentDetails/);
    assert.match(details, /concept\?\.name|concept\.name/);
    assert.match(details, /concept &&/);
    assert.match(details, /Illustrative document and metadata only/);
    assert.match(outliers, /There are no qualifying outlier documents/);
});

test("Help dialog exposes task guidance, verified project links, and native dialog dismissal", () => {
    const help = fs.readFileSync(
        new URL("../src/components/HelpDialog.tsx", import.meta.url),
        "utf8",
    );
    assert.match(help, /showModal\(\)/);
    assert.match(help, /onCancel/);
    assert.match(help, /trigger\?\.focus/);
    assert.match(help, /Create a project and upload/);
    assert.match(help, /analysis result summaries as CSV or JSON/);
    assert.match(help, /stanfordhci\.github\.io\/lloom\/about\/get-started\.html/);
    assert.match(help, /doi\.org\/10\.1145\/3613904\.3642830/);
    assert.match(help, /Close Help and About/);
});
