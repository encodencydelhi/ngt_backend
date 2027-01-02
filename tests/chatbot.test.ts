import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import { loadConfig } from "../src/secure/env.ts";
import { secureIndexes } from "../src/secure/store.ts";

const origin = "http://localhost:3002";
const values = {
  WEBSITE_URL: "https://site.example.test",
  NODE_ENV: "test",
  HOST: "127.0.0.1",
  PORT: "8000",
  MONGO_URL: "mongodb://localhost/unused",
  ADMIN_ORIGIN: "http://localhost:3003",
  CORS_ORIGINS: origin + ",http://localhost:3003",
  TRUST_PROXY: "127.0.0.1",
  COOKIE_NAME: "ngt-chatbot-test",
  COOKIE_SECURE: "false",
  COOKIE_SAME_SITE: "strict",
  ACCESS_TOKEN_KEY: randomBytes(32).toString("hex"),
  DATA_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
};
let memory: MongoMemoryServer;
let server: { close(): void; address(): { port: number } };
let api: string;
let verify: typeof import("../src/chatbot/modules/contact/verify.service.ts");

const visitor = () => ({ ip: "203.0.113." + Math.ceil(Math.random() * 250), browser: randomUUID() });
const call = (path: string, body: unknown, from = visitor(), headers: Record<string, string> = {}) =>
  fetch(api + path, {
    method: body === undefined ? "GET" : "POST",
    headers: { Origin: origin, "Content-Type": "application/json", "X-Forwarded-For": from.ip, "X-Chat-Browser": from.browser, ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

before(async () => {
  // The chatbot reads its settings when it is loaded. No test may reach OpenAI or a voice service: the AI is off unless
  // CHATBOT_AI says so, even with a key set (as here), and the voice keys are blank.
  Object.assign(process.env, values, { ALLOWED_ORIGINS: origin, CHATBOT_AI: "", OPENAI_API_KEY: "sk-not-a-real-key", SARVAM_API_KEY: "", ELEVENLABS_API_KEY: "", CARTESIA_API_KEY: "", DEEPGRAM_API_KEY: "" });
  memory = await MongoMemoryServer.create({ binary: { version: process.env.MONGOMS_VERSION || "8.0.10" } });
  await mongoose.connect(memory.getUri("ngt_chatbot_test"));
  await secureIndexes();
  // @ts-expect-error The Express entry point is JavaScript.
  const { createApp } = await import("../server.js");
  verify = await import("../src/chatbot/modules/contact/verify.service.ts");
  server = await new Promise(resolve => {
    const running = createApp(loadConfig(values)).listen(0, "127.0.0.1", () => resolve(running));
  });
  api = "http://127.0.0.1:" + server.address().port + "/api/v1";
});
after(async () => {
  server?.close();
  await mongoose.disconnect();
  await memory?.stop();
});

test("the chat's public settings are served, and only to the website's own origins", async () => {
  const response = await call("/chat/config", undefined);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).data.enabled, true);
  assert.equal((await call("/chat/config", undefined, visitor(), { Origin: "https://elsewhere.example" })).status, 403);
});

const replyOf = async (response: Response) =>
  (await response.text()).split("\n").filter(line => line.startsWith("data: ")).map(line => JSON.parse(line.slice(6))).map(event => event.delta || event.error || "").join("");

test("with the AI off the chat answers in the website's fixed words, and nothing goes to OpenAI", async () => {
  const from = visitor(), sessionId = randomUUID();
  const real = globalThis.fetch;
  const outside: string[] = [];
  globalThis.fetch = (input, init) => {
    const url = String(input instanceof Request ? input.url : input);
    if (/openai\.com/.test(url)) outside.push(url);
    return real(input, init);
  };
  try {
    const ask = async (message: string) => replyOf(await call("/chat", { sessionId, message }, from));
    assert.match(await ask("What is Ann Sewa?"), /dry ration.*activities\/missions\/ann-sewa/s);
    assert.match(await ask("IHWE kab hai?"), /19–21 August 2027/);
    assert.match(await ask("80G की रसीद कैसे मिलेगी?"), /पैन/);
    // Nothing on the website about it: said so, with the office's number
    const unknown = await ask("Who won the cricket match?");
    assert.match(unknown, /96549 00525/);
    assert.doesNotMatch(unknown, /NO_ANSWER|mokshavoyage/i);
    // No WhatsApp here: the callback is never said to be noted
    await ask("mujhe call karo");
    assert.match(await ask("9654120837"), /note nahi hua/);
  } finally {
    globalThis.fetch = real;
  }
  assert.deepEqual(outside, []);
  assert.deepEqual((await (await call("/chat/config", undefined, from)).json()).data.voice, { call: false, message: false });
  assert.equal((await call("/chat/call", { engine: "pipeline", sessionId }, from)).status, 200);
});

test("the fixed answers find the right subject", async () => {
  // (by a name held apart: the chatbot has its own, looser type-check, tsconfig.chatbot.json)
  const answers: string = "../src/chatbot/modules/chat/chat.siteAnswers.ts";
  const { siteAnswer, plainCallbackReply } = await import(answers);
  const now = new Date("2027-01-02T06:00:00Z");
  const about = (message: string, earlier: string[] = []) => siteAnswer(message, "hinglish", earlier, now)?.id ?? null;
  for (const [message, id] of [
    ["ann sewa ke liye donate karna hai", "donate"], ["paise kat gaye", "payment-problem"], ["volunteer kaise bane", "volunteer"], ["grand master of yoga ki fees", "grand-master"],
    ["mere papa ka dehant ho gaya", "bereaved"], ["ambulance chahiye", "emergency"], ["main marna chahta hoon", "distress"], ["कथा कब है", "katha"], ["what services do you provide", "missions"],
    ["trust kya kya karta hai", "missions"], ["office ka address", "contact"], ["Ganga", null], ["pizza recipe", null],
  ] as const) assert.equal(about(message), id, message);
  assert.equal(about("kab hai?", ["IHWE ke baare mein batao"]), "ihwe");
  assert.equal(about("pizza kaise banta hai", ["IHWE ke baare mein batao"]), null);
  // Past its last day an event is said to be over, and leaves the list
  const later = new Date("2027-12-01T06:00:00Z");
  assert.match(siteAnswer("ihwe", "en", [], later).text, /edition is over/);
  assert.doesNotMatch(siteAnswer("events", "en", [], later).text, /2027/);
  assert.deepEqual(plainCallbackReply("Aapko call kis samay karna theek rahega?", "kal subah 10 baje", false), { preferredTime: "kal subah 10 baje" });
  assert.deepEqual(plainCallbackReply("Hamari team aapse kis bhasha mein baat kare?", "hindi", false), { language: "Hindi" });
  assert.deepEqual(plainCallbackReply("", "OTP nahi dunga", true), { declinesOtp: true });
  assert.deepEqual(plainCallbackReply("", "OTP nahi aaya", true), { resendOtp: true });
});

test("bad input is refused", async () => {
  assert.equal((await call("/chat", { sessionId: "x", message: "" })).status, 400);
  assert.equal((await call("/chat/start", { name: { $gt: "" } })).status, 400);
});

test("a shared address and a common name never open someone else's chat", async () => {
  const first = visitor(), sessionId = randomUUID();
  const start = async (from: typeof first, id: string) => (await (await call("/chat/start", { sessionId: id, name: "Rahul" }, from)).json()).data;
  await start(first, sessionId);
  const asked = await call("/chat", { sessionId, message: "My private question" }, first);
  assert.equal(asked.status, 200);
  await asked.text();
  // The same browser does get its chat back, so the check below is a real one
  assert.equal((await start(first, randomUUID())).sessionId, sessionId);
  const other = await start({ ip: first.ip, browser: randomUUID() }, randomUUID());
  assert.notEqual(other.sessionId, sessionId);
  assert.doesNotMatch(JSON.stringify(other), /private question/);
});

test("earlier chats of a phone number need its verified code", async () => {
  const response = await call("/chat/history", { phone: "9876543210" });
  assert.ok([400, 401, 403].includes(response.status), String(response.status));
});

test("there is no master code, and a stored code is hashed and never given back", async () => {
  const phone = "9876543210";
  for (const code of ["123456", "000000"]) assert.equal((await verify.verifyPhoneOtpService(phone, code)).success, false);
  // WhatsApp is not set up here, so nothing is sent and the answer says so without the code
  const sent = await verify.sendPhoneOtpService(phone, "CHAT_CALL");
  assert.equal(sent.success, false);
  assert.doesNotMatch(JSON.stringify(sent), /\d{6}/);
});

test("the chat is limited per visitor", async () => {
  const from = visitor();
  const statuses = await Promise.all(Array.from({ length: 60 }, () => call("/chat/start", { sessionId: randomUUID(), name: "Asha" }, from).then(r => r.status)));
  assert.ok(statuses.includes(429));
});

test("the team's chat routes stay behind the gate", async () => {
  for (const path of ["/admin/chats", "/admin/chatbot", "/admin/service-keys"]) assert.ok([401, 404].includes((await call(path, undefined)).status));
});
