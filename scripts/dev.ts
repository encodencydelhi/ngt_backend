import { type ChildProcess, spawn } from "node:child_process";
import { readdirSync, statSync, watch } from "node:fs";
import { join } from "node:path";

const ENTRY = "server.js", FOLDER = "src";
const say = (text: string) => process.stdout.write(`[dev] ${text}\n`);

/** When a file was last written, or 0 when it is not there */
function writtenAt(path: string): number {
  const found = statSync(path, { throwIfNoEntry: false });
  return found?.isFile() ? found.mtimeMs : 0;
}
const known = new Map([ENTRY, ...readdirSync(FOLDER, { recursive: true, encoding: "utf8" }).map((name) => join(FOLDER, name))].map((path) => [path, writtenAt(path)]));

let api: ChildProcess | undefined;
let restarting = false;
function start() {
  restarting = false;
  api = spawn(process.execPath, [ENTRY], { stdio: "inherit" });
  api.once("exit", () => {
    api = undefined;
    if (restarting) start();
    else say("The API stopped. It starts again when a file is saved.");
  });
}

let timer: NodeJS.Timeout | undefined;
function check(path: string) {
  const at = writtenAt(path);
  if (at === (known.get(path) ?? 0)) return;
  known.set(path, at);
  // An editor or git writes several files at once
  clearTimeout(timer);
  timer = setTimeout(() => {
    say(`${path} was changed, starting again`);
    restarting = true;
    if (api) api.kill();
    else start();
  }, 300);
}
watch(FOLDER, { recursive: true }, (_event, name) => { if (name) check(join(FOLDER, name)); });
watch(".", (_event, name) => { if (name === ENTRY) check(ENTRY); });
process.once("exit", () => api?.kill());
for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => process.exit());
start();
