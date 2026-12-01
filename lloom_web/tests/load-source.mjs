// Exercise actual TypeScript modules without a build directory or a test framework.
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const root = fileURLToPath(new URL("../src", import.meta.url));
const nativeRequire = createRequire(import.meta.url);
export function sourceLoader() {
    const cache = new Map();
    const revalidatedPaths = [];
    function load(filename) {
        const resolved = path.resolve(root, filename);
        if (cache.has(resolved)) return cache.get(resolved).exports;
        const loadedModule = { exports: {} };
        cache.set(resolved, loadedModule);
        const code = ts.transpileModule(fs.readFileSync(resolved, "utf8"), {
            compilerOptions: {
                module: ts.ModuleKind.CommonJS,
                target: ts.ScriptTarget.ES2022,
                jsx: ts.JsxEmit.ReactJSX,
            },
        }).outputText;
        function require(specifier) {
            if (specifier === "server-only") return {};
            if (specifier === "next/server") {
                class NextResponse extends Response {
                    static json(body, init) {
                        return Response.json(body, init);
                    }
                }
                return { NextResponse };
            }
            if (specifier === "next/cache")
                return { revalidatePath: (...args) => revalidatedPaths.push(args) };
            if (specifier.startsWith(".") || specifier.startsWith("@/")) {
                let target = specifier.startsWith("@/")
                    ? path.join(root, specifier.slice(2))
                    : path.resolve(path.dirname(resolved), specifier);
                if (fs.existsSync(target) && fs.statSync(target).isDirectory())
                    target = path.join(target, "index.ts");
                if (!fs.existsSync(target)) target += ".ts";
                return load(target);
            }
            return nativeRequire(specifier);
        }
        vm.runInNewContext(
            `(function(require,module,exports){${code}\n})`,
            {
                process,
                Response,
                Request,
                Headers,
                URL,
                URLSearchParams,
                FormData,
                ReadableStream,
                AbortSignal,
                AbortController,
                setTimeout: (...args) => globalThis.setTimeout(...args),
                clearTimeout: (...args) => globalThis.clearTimeout(...args),
                fetch: (...args) => globalThis.fetch(...args),
                console,
            },
            { filename: resolved },
        )(require, loadedModule, loadedModule.exports);
        return loadedModule.exports;
    }
    load.revalidatedPaths = revalidatedPaths;
    return load;
}
