import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { Workspace } from "@biomejs/wasm-nodejs";

const root = process.cwd();
const project = "/workspace";
const mode = process.argv[2];
if (mode !== "lint" && mode !== "format") throw new Error("Expected lint or format");
const scoped = [
  join(root, "server.js"),
  ...["src/secure", "scripts", "tests"].flatMap(directory =>
    readdirSync(join(root, directory), { recursive: true, withFileTypes: true })
      .filter(entry => entry.isFile() && /\.(?:[cm]?js|tsx?)$/.test(entry.name))
      .map(entry => join(entry.parentPath, entry.name)),
  ),
];
const selected = process.argv.slice(3).map(file => resolve(root, file));
const files = selected.length ? scoped.filter(file => selected.includes(file)) : scoped;
if (selected.some(file => !files.includes(file))) throw new Error("Select files within the configured Biome scope");

const configuration = JSON.parse(readFileSync(join(root, "biome.json"), "utf8"));
const workspace = new Workspace();
const { projectKey } = workspace.openProject({ path: project, openUninitialized: true });
const settings = workspace.updateSettings({ projectKey, configuration, workspaceDirectory: project });
if (settings.diagnostics.length) {
  for (const diagnostic of settings.diagnostics) process.stderr.write(diagnostic.description + "\n");
  workspace.free();
  throw new Error("Invalid Biome configuration");
}

// Biome has no duplicate-import lint rule. Use its parsed import declarations,
// so comments, dynamic imports, exports and strings cannot be mistaken for imports.
function duplicateImports(ast: string) {
  const seen = new Set<string>(),
    duplicates = new Set<string>();
  for (const declaration of ast.matchAll(/^ {8}JsImport \{\n([\s\S]*?)^ {8}\},$/gm)) {
    const token = declaration[1].match(/value_token: JS_STRING_LITERAL@\d+\.\.\d+ ("(?:\\.|[^"\\])*")/);
    if (!token) continue;
    const specifier = (JSON.parse(token[1]) as string).slice(1, -1);
    if (seen.has(specifier)) duplicates.add(specifier);
    seen.add(specifier);
  }
  return duplicates;
}

let errors = 0,
  warnings = 0;
try {
  for (const file of files) {
    const name = relative(root, file).replaceAll("\\", "/");
    const path = project + "/" + name;
    const source = readFileSync(file, "utf8");
    workspace.openFile({ projectKey, path, content: { type: "fromClient", content: source, version: 0 } });
    try {
      if (mode === "format") {
        const result = workspace.formatFile({ projectKey, path }) as { code: string };
        if (result.code !== source) writeFileSync(file, result.code);
        continue;
      }
      const result = workspace.pullDiagnostics({ projectKey, path, categories: ["syntax", "lint"], diagnosticLevel: "warning" });
      errors += result.errors;
      warnings += result.warnings;
      for (const diagnostic of result.diagnostics) {
        const offset = diagnostic.location.span?.[0] ?? 0;
        const position = Buffer.from(source).subarray(0, offset).toString().split("\n");
        process.stdout.write(`${name}:${position.length}:${position.at(-1)!.length + 1} ${diagnostic.severity} ${diagnostic.category ?? "syntax"} ${diagnostic.description}\n`);
      }
      for (const specifier of duplicateImports(workspace.getSyntaxTree({ projectKey, path }).ast)) {
        errors++;
        process.stdout.write(`${name} error noDuplicateImports Duplicate import from ${specifier}\n`);
      }
    } finally {
      workspace.closeFile({ projectKey, path });
    }
  }
} finally {
  workspace.free();
}
process.stdout.write(`Biome checked ${files.length} files: ${errors} errors, ${warnings} warnings.\n`);
if (errors) process.exitCode = 1;
