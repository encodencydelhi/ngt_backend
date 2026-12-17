import assert from "node:assert/strict";
import { Writable } from "node:stream";
import { test } from "node:test";
import { MongoServerError } from "mongodb";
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

test("error codes survive redaction and duplicate-key diagnostics never reveal duplicate values", () => {
  const lines: string[] = [];
  const destination = new Writable({
    write(chunk, _encoding, callback) {
      lines.push(chunk.toString());
      callback();
    },
  });
  const logger = createLogger("info", destination);
  const duplicate = new MongoServerError({
    code: 11000,
    errmsg: 'E11000 duplicate key error collection: test.users index: email_1 dup key: { email: "private@example.test", phone: "919876543210" }',
    keyValue: { email: "private@example.test", phone: "919876543210" },
    keyPattern: { email: 1 },
  });
  logger.error({ event: "request_error", err: duplicate, code: "132456", details: { code: "132456" } });
  logger.error(duplicate);
  logger.error({ event: "fatal", message: duplicate.message, stack: duplicate.stack });
  logger.error({ event: "network_error", err: Object.assign(new Error("Connect failed for net@example.test"), { code: "ECONNRESET" }) });
  logger.info({ event: "dev_otp", channel: "email", developmentCode: "132456" });
  logger.error({ event: "plain_error", err: new Error("No code") });

  const [request, direct, fatal, network, development, plain] = lines.map(line => JSON.parse(line));
  for (const row of [request, direct]) {
    assert.equal(row.err.code, 11000);
    assert.equal(row.err.message, "MongoDB duplicate key error");
    assert.equal(row.msg, "MongoDB duplicate key error");
    assert(row.err.stack.includes(" at "));
    assert(!Object.hasOwn(row.err, "keyValue"));
    assert(!Object.hasOwn(row.err, "errorResponse"));
  }
  assert.equal(request.code, "[redacted]");
  assert.equal(request.details.code, "[redacted]");
  assert.equal(fatal.message, "MongoDB duplicate key error");
  assert.equal(network.err.code, "ECONNRESET");
  assert.equal(development.developmentCode, "132456");
  assert(!Object.hasOwn(plain.err, "code"));
  assert.doesNotMatch(lines.slice(0, 4).join(""), /private@example\.test|919876543210|net@example\.test|132456/);
});
