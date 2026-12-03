import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { once } from "node:events";
import { verifyPersistence } from "./browser-persistence.mjs";

// Own only the child processes and fresh temporary directory created here.
export async function verifyRestart(page, baseUrl) {
    const root = fileURLToPath(new URL("../../", import.meta.url));
    const python =
        process.env.LLOOM_TEST_PYTHON ||
        path.join(
            root,
            "text_lloom",
            ".venv",
            process.platform === "win32" ? "Scripts/python.exe" : "bin/python",
        );
    const directory = await mkdtemp(path.join(tmpdir(), "lloom-settings-browser-"));
    const testEncryptionKey = randomBytes(32).toString("base64url");
    let child;
    async function start() {
        try {
            await fetch("http://127.0.0.1:8001/health", { signal: AbortSignal.timeout(1000) });
            throw new Error("Port 8001 must be free for the isolated restart test.");
        } catch (error) {
            if (error.message === "Port 8001 must be free for the isolated restart test.")
                throw error;
        }
        child = spawn(
            python,
            [
                path.join(root, "lloom_web/tests/settings_backend.py"),
                "--database",
                path.join(directory, "isolated.db"),
            ],
            {
                stdio: "ignore",
                windowsHide: true,
                env: {
                    ...process.env,
                    LLOOM_TEST_MODEL_CREDENTIAL_ENCRYPTION_KEY: testEncryptionKey,
                },
            },
        );
        let spawnError;
        child.on("error", (error) => {
            spawnError = error;
        });
        for (let attempt = 0; attempt < 120; attempt++) {
            if (spawnError) throw new Error("Unable to launch the test Python interpreter.");
            if (child.exitCode !== null)
                throw new Error("Isolated backend exited before readiness.");
            try {
                if (
                    (
                        await fetch("http://127.0.0.1:8001/health", {
                            signal: AbortSignal.timeout(1000),
                        })
                    ).ok
                )
                    return;
            } catch {
                /* Await local readiness only. */
            }
            await new Promise((resolve) => setTimeout(resolve, 500));
        }
        throw new Error("Isolated backend did not become ready.");
    }
    async function stop() {
        if (child && child.exitCode === null && child.signalCode === null) {
            const exited = once(child, "exit");
            child.kill();
            await exited;
        }
        child = undefined;
    }
    try {
        await start();
        const before = await verifyPersistence(page, baseUrl, true);
        await stop();
        await start();
        const after = await verifyPersistence(page, baseUrl, false);
        return { before, after };
    } finally {
        await stop();
        if (
            path.dirname(path.resolve(directory)) !== path.resolve(tmpdir()) ||
            !path.basename(directory).startsWith("lloom-settings-browser-")
        )
            throw new Error(
                "Refusing to remove a directory outside this test's temporary location.",
            );
        await rm(directory, { recursive: true, force: true });
    }
}
