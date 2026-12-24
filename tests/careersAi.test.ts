import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import { ObjectId } from "mongodb";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import sharp from "sharp";
import { loadConfig } from "../src/secure/env.ts";
import { database, secureIndexes } from "../src/secure/store.ts";
import { recordOpenAIUsage } from "../src/secure/openaiBudget.ts";
import { aiResultFor } from "../src/secure/careers/routes.ts";
import { calculateDeterministicScore } from "../src/secure/careers/ai.ts";
// @ts-expect-error The legacy Express entry point is JavaScript.
import { createApp } from "../server.js";

// CV screening with OpenAI replaced by a local stand-in: which model answers what, how often, and what a candidate
// sees when OpenAI cannot answer. Nothing here reaches OpenAI.
const site = "http://localhost:3002", admin = "http://localhost:3003";
const secret = () => randomBytes(32).toString("hex");
const config = loadConfig({ WEBSITE_URL: "https://site.example.test", NODE_ENV: "test", HOST: "127.0.0.1", PORT: "8000", MONGO_URL: "mongodb://localhost/unused",
  ADMIN_ORIGIN: admin, CORS_ORIGINS: site + "," + admin, TRUST_PROXY: "0", COOKIE_NAME: "ngt-careers-ai-test", COOKIE_SECURE: "false", COOKIE_SAME_SITE: "strict",
  ACCESS_TOKEN_KEY: secret(), DATA_ENCRYPTION_KEY: secret() });
let memory: MongoMemoryServer;
let server: ReturnType<ReturnType<typeof createApp>["listen"]>;
let base: string;

type OpenAICall = { model: string; reasoning_effort?: string; max_completion_tokens?: number; messages: { role: string; content: unknown }[] };
let openaiCalls: OpenAICall[] = [];
let openaiReply: (call: OpenAICall) => Response;
const realFetch = globalThis.fetch;
const savedEnv = { key: process.env.OPENAI_API_KEY, main: process.env.OPENAI_MODEL, fast: process.env.OPENAI_MODEL_FAST };

const completion = (content: object, usage = { prompt_tokens: 1000, completion_tokens: 200 }) => new Response(JSON.stringify({
  choices: [{ message: { content: JSON.stringify(content) }, finish_reason: "stop" }], usage,
}), { status: 200, headers: { "Content-Type": "application/json" } });
const profileAnswer = {
  candidate: { name: "Synthetic Person", email: null, phone: null, phones: [], location: "Synthetic City", linkedin: null, gender: null },
  educationDetails: [], experienceDetails: [], certifications: [], skills: ["Field coordination"], achievements: [], languages: ["Hindi"],
  currentCompany: null, currentDesignation: null, totalExperience: null, noticePeriod: null, currentCTC: null, expectedCTC: null,
};
const dimension = (score: number) => ({ score, evidence: ["Synthetic evidence"] });
const evalAnswer = (score: number) => ({
  evaluation: { relevantExperience: dimension(score), skills: { score, matched: [], missing: [] }, education: dimension(score),
    industryExperience: dimension(score), roleFit: dimension(score), location: dimension(score) },
  matchedRequirements: [], missingRequirements: [], strengths: ["Synthetic strength"], gaps: [], explanation: "Synthetic explanation.",
});
const userPrompt = (call: OpenAICall) => String(call.messages.find(message => message.role === "user")?.content ?? "");
const isMatchCall = (call: OpenAICall) => userPrompt(call).includes("JOB DESCRIPTION");
const answerAll = (score = 85) => (call: OpenAICall) => completion(isMatchCall(call) ? evalAnswer(score) : profileAnswer);
const openaiDown = () => new Response(JSON.stringify({ error: { message: "Incorrect API key provided" } }), { status: 401 });

const jobs = [new ObjectId(), new ObjectId(), new ObjectId()];
const keyHash = (key: string) => createHash("sha256").update(key).digest("hex");

/** A synthetic candidate with a CV and no screening yet. */
async function newCandidate() {
  const id = new ObjectId(), key = randomBytes(24).toString("base64url"), now = new Date();
  await database().collection("ngt_career_candidates").insertOne({ _id: id, editKeyHash: keyHash(key), createdAt: now, updatedAt: now, deletedAt: null,
    cv: { fileId: new ObjectId(), originalFileName: "cv.pdf", fileType: "pdf", fileSize: 10, rawText: "Synthetic CV text about field coordination. ".repeat(6) } });
  return { id, headers: { Cookie: `ngt_career_${id.toHexString()}=${key}`, Origin: site } };
}

const analyze = (candidate: { id: ObjectId; headers: Record<string, string> }, jobSlug: string) =>
  realFetch(base + "/careers/cv/analyze", { method: "POST", headers: { "Content-Type": "application/json", ...candidate.headers },
    body: JSON.stringify({ candidateId: candidate.id.toHexString(), jobId: jobSlug }) });

before(async () => {
  memory = await MongoMemoryServer.create({ binary: { version: process.env.MONGOMS_VERSION || "8.0.10" } });
  await mongoose.connect(memory.getUri("ngt_careers_ai_test"));
  await secureIndexes();
  const now = new Date();
  await database().collection("ngt_career_jobs").insertMany(jobs.map((_id, index) => ({
    _id, slug: "synthetic-role-" + index, title: "Synthetic Role " + index, department: "Humanitarian Services", location: "Synthetic City",
    experienceMin: 1, experienceMax: 4, skills: ["Field coordination"], requirements: ["Synthetic requirement"], responsibilities: ["Synthetic duty"],
    status: "OPEN", views: 0, deletedAt: null, createdAt: now, eligibilityThreshold: 40,
  })));
  process.env.OPENAI_API_KEY = "synthetic-test-key";
  delete process.env.OPENAI_MODEL;
  delete process.env.OPENAI_MODEL_FAST;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (!url.startsWith("https://api.openai.com/")) return realFetch(input, init);
    const call = JSON.parse(String(init?.body)) as OpenAICall;
    openaiCalls.push(call);
    return openaiReply(call);
  }) as typeof fetch;
  server = createApp(config).listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
});

beforeEach(() => {
  openaiCalls = [];
  openaiReply = answerAll();
});

after(async () => {
  globalThis.fetch = realFetch;
  for (const [name, value] of [["OPENAI_API_KEY", savedEnv.key], ["OPENAI_MODEL", savedEnv.main], ["OPENAI_MODEL_FAST", savedEnv.fast]] as const) {
    if (value === undefined) delete process.env[name]; else process.env[name] = value;
  }
  await new Promise(resolve => server.close(resolve));
  await mongoose.disconnect();
  await memory.stop();
});

test("a CV's details are read once by the fast model; every role is scored by the main model, and a finished check is reused", async () => {
  const candidate = await newCandidate();

  const first = await analyze(candidate, "synthetic-role-0");
  assert.equal(first.status, 200);
  const firstBody = (await first.json()) as { data: { verdict: string; matchScore?: number; provider: string } };
  assert.equal(firstBody.data.provider, "OpenAI");
  assert.equal(firstBody.data.verdict, "Eligible");
  assert.equal(firstBody.data.matchScore, 85);
  assert.equal(openaiCalls.length, 2);
  const profileCall = openaiCalls.find(call => !isMatchCall(call));
  const matchCall = openaiCalls.find(isMatchCall);
  assert.ok(profileCall && matchCall);
  assert.equal(profileCall.model, "gpt-6-luna");
  assert.equal(profileCall.reasoning_effort, "low");
  assert.equal(matchCall.model, "gpt-6.2-sol");
  assert.equal(matchCall.reasoning_effort, undefined, "the match keeps the model's default reasoning");
  for (const call of [profileCall, matchCall]) {
    assert.ok(Number(call.max_completion_tokens) > 0, "every call has an output limit");
    assert.ok(userPrompt(call).trimEnd().endsWith(">>>"), "the CV comes last, after the text every candidate shares");
  }
  assert.ok(!userPrompt(profileCall).includes("Synthetic Role"), "reading the CV does not need the job");
  const stored = await database().collection("ngt_career_candidates").findOne({ _id: candidate.id });
  assert.ok(stored?.profileExtractedAt instanceof Date);
  assert.equal(stored?.name, "Synthetic Person");

  openaiCalls = [];
  assert.equal((await analyze(candidate, "synthetic-role-1")).status, 200);
  assert.equal(openaiCalls.length, 1, "a second role only scores the match");
  assert.ok(isMatchCall(openaiCalls[0]));

  openaiCalls = [];
  assert.equal((await analyze(candidate, "synthetic-role-0")).status, 200);
  assert.equal(openaiCalls.length, 0, "the finished check for the same role is reused");
});

test("when OpenAI cannot answer, the keyword check neither rules a candidate out nor in, hides its score and is retried later", async () => {
  openaiReply = openaiDown;
  const candidate = await newCandidate();
  const response = await analyze(candidate, "synthetic-role-2");
  assert.equal(response.status, 200);
  const body = (await response.json()) as { data: { verdict: string; matchScore?: number; breakdown?: unknown; provider: string; explanation: string } };
  assert.equal(body.data.provider, "CV");
  assert.equal(body.data.verdict, "Partial Match");
  assert.equal(body.data.matchScore, undefined);
  assert.equal(body.data.breakdown, undefined);
  assert.match(body.data.explanation, /not available/i);
  const analyses = database().collection("ngt_career_analyses");
  const filter = { candidateId: candidate.id, jobId: jobs[2], status: "COMPLETED" };
  assert.equal(await analyses.countDocuments(filter), 1);
  const stored = await database().collection("ngt_career_candidates").findOne({ _id: candidate.id });
  assert.equal(stored?.profileExtractedAt, undefined, "OpenAI did not read the CV, so the next check asks again");

  assert.equal((await analyze(candidate, "synthetic-role-2")).status, 200);
  assert.equal(await analyses.countDocuments(filter), 1, "a reload soon after reuses the keyword result");

  await analyses.updateMany(filter, { $set: { createdAt: new Date(Date.now() - 31 * 60_000) } });
  openaiReply = answerAll(85);
  openaiCalls = [];
  const retried = (await (await analyze(candidate, "synthetic-role-2")).json()) as { data: { provider: string; verdict: string } };
  assert.equal(retried.data.provider, "OpenAI");
  assert.equal(retried.data.verdict, "Eligible");
  assert.equal(openaiCalls.length, 2, "OpenAI now reads the details too");
});

test("a keyword result is always Partial Match, and the domain cap applies to the AI's scores only", () => {
  assert.equal(aiResultFor(30, 40, "OpenAI"), "Not Eligible");
  assert.equal(aiResultFor(30, 40), "Not Eligible");
  assert.equal(aiResultFor(30, 40, "CV"), "Partial Match");
  assert.equal(aiResultFor(80, 40, "CV"), "Partial Match");
  assert.equal(aiResultFor(80, 40, "OpenAI"), "Eligible");
  const scores = { relevantExperience: { score: 100 }, skills: { score: 20 }, education: { score: 50 }, industryExperience: { score: 30 }, roleFit: { score: 30 }, location: { score: 50 } };
  assert.equal(calculateDeterministicScore(scores), 30);
  assert.equal(calculateDeterministicScore(scores, { domainCaps: false }), 51);
});

test("reading a job changes nothing; one job_view per visitor counts the view", async () => {
  const views = async () => (await database().collection("ngt_career_jobs").findOne({ _id: jobs[0] }))?.views;
  const before = await views();
  assert.equal((await realFetch(base + "/careers/jobs/synthetic-role-0")).status, 200);
  assert.equal((await realFetch(base + "/careers/jobs/synthetic-role-0")).status, 200);
  assert.equal(await views(), before, "a GET never writes");
  const track = () => realFetch(base + "/careers/track", { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ type: "job_view", jobId: jobs[0].toHexString() }) });
  assert.equal((await track()).status, 204);
  assert.equal((await track()).status, 204);
  assert.equal(await views(), (before ?? 0) + 1);
});

test("the photo check uses the fast model and counts its tokens even when it refuses the photo", async () => {
  openaiReply = () => completion({ isSafe: true, isPerson: false, isBlurry: false }, { prompt_tokens: 300, completion_tokens: 40 });
  const candidate = await newCandidate();
  const photo = await sharp({ create: { width: 200, height: 200, channels: 3, background: "#7a8c99" } }).jpeg().toBuffer();
  const form = new FormData();
  form.append("photo", new Blob([new Uint8Array(photo)], { type: "image/jpeg" }), "photo.jpg");
  const response = await realFetch(base + `/careers/candidates/${candidate.id.toHexString()}/photo`, { method: "POST", headers: candidate.headers, body: form });
  assert.equal(response.status, 400);
  assert.equal(openaiCalls.length, 1);
  assert.equal(openaiCalls[0].model, "gpt-6-luna");
  assert.equal(openaiCalls[0].reasoning_effort, "low");
  const today = new Date().toISOString().split("T")[0];
  const usage = await database().collection("ngt_openai_budget").findOne({ _id: today + ":careers-photo" } as never);
  assert.equal(usage?.calls, 1);
  assert.equal(usage?.promptTokens, 300);
});

test("usage is priced per model, with cached prompt tokens at the cached rate", async () => {
  const purpose = "careers-pricing-test";
  await recordOpenAIUsage("gpt-6-luna", 1_000_000, 1_000_000, purpose, 500_000);
  await recordOpenAIUsage("gpt-6.2-sol", 1_000_000, 100_000, purpose + "-sol");
  const today = new Date().toISOString().split("T")[0];
  const budget = database().collection("ngt_openai_budget");
  const luna = await budget.findOne({ _id: today + ":" + purpose } as never);
  const sol = await budget.findOne({ _id: today + ":" + purpose + "-sol" } as never);
  assert.ok(Math.abs(Number(luna?.estimatedCostUsd) - 0.555) < 1e-9, "0.5M x $0.10 + 0.5M x $0.01 + 1M x $0.50, per million");
  assert.ok(Math.abs(Number(sol?.estimatedCostUsd) - 3) < 1e-9, "1M x $2 + 0.1M x $10, per million");
});
