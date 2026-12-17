import assert from "node:assert/strict";
import { Writable } from "node:stream";
import { test } from "node:test";
import { createLogger } from "../src/secure/log.ts";

test("structured logs redact credentials and personal data at the root and inside objects", () => {
  const lines: string[] = [];
  const destination = new Writable({
    write(chunk, _encoding, callback) {
      lines.push(chunk.toString());
      callback();
    },
  });
  const log = createLogger("info", destination);
  log.info({
    event: "redaction_test",
    password: "test-password",
    token: "test-token",
    authorization: "test-auth",
    email: "person@example.test",
    headers: { authorization: "bearer-private", cookie: "session-private" },
    details: { password: "nested-password", token: "nested-token", email: "nested@example.test", phone: "1234567890", status: "ready" },
  });
  assert.equal(lines.length, 1);
  const row = JSON.parse(lines[0]);
  assert.equal(row.service, "ngt_backend");
  assert.equal(row.event, "redaction_test");
  for (const field of ["password", "token", "authorization", "email"]) assert.equal(row[field], "[redacted]");
  assert.deepEqual(row.headers, { authorization: "[redacted]", cookie: "[redacted]" });
  assert.deepEqual(row.details, { password: "[redacted]", token: "[redacted]", email: "[redacted]", phone: "[redacted]", status: "ready" });
  assert.doesNotMatch(lines[0], /test-password|test-token|test-auth|person@example\.test|bearer-private|session-private|nested-password|nested-token|nested@example\.test|1234567890/);
});
