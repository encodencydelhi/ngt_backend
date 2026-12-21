import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";

test("every *MessageCopy.json file is registered in MESSAGE_COPY_SOURCES and REGISTRATION_SERVICES", () => {
  const secureDir = new URL("../src/secure/", import.meta.url);
  const copyFiles = readdirSync(secureDir)
    .filter((file) => file.endsWith("MessageCopy.json"))
    .sort();

  assert.ok(copyFiles.length > 0, "expected at least one *MessageCopy.json file");

  const catalogSource = readFileSync(
    new URL("../src/secure/messageTemplates.ts", import.meta.url),
    "utf8",
  );

  for (const file of copyFiles) {
    const match = catalogSource.match(
      new RegExp(`\\{\\s*file:\\s*"${file.replaceAll(".", "\\.")}"[^}]*servicePath:\\s*"([^"]+)"`),
    );
    assert.ok(
      match,
      `${file} is missing from MESSAGE_COPY_SOURCES in src/secure/messageTemplates.ts`,
    );
    const servicePath = match[1];
    assert.ok(
      catalogSource.includes(`path: "${servicePath}"`),
      `servicePath ${servicePath} for ${file} is missing from REGISTRATION_SERVICES in src/secure/messageTemplates.ts`,
    );
  }
});
