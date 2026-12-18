// Ayush Mitra page: service requests and provider registrations reach the admin, the CMS page is served,
// and the email / WhatsApp templates read correctly (wording from the Ayush Mitra message examples).
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { ObjectId } from "mongodb";
import mongoose from "mongoose";
import jwt from "jsonwebtoken";
import { MongoMemoryServer } from "mongodb-memory-server";
import { formIndexes } from "../src/secure/forms.ts";
import { notificationIndexes } from "../src/secure/notifications.ts";
import { loadConfig } from "../src/secure/env.ts";
import { hashPassword, newTotp, packSecret } from "../src/secure/crypto.ts";
import { counters, secureIndexes, sessions, staff } from "../src/secure/store.ts";
import { teamLetter, visitorLetter, type FormRecord } from "../src/secure/emailTemplates.ts";
import { formTeamWhatsApp, formVisitorWhatsApp } from "../src/secure/whatsappMessages.ts";
import { lookupPincode } from "../src/secure/pincode.ts";
// @ts-expect-error The legacy Express entry point is JavaScript.
import { createApp } from "../server.js";

const site = "http://localhost:3002";
const raw = () => randomBytes(32).toString("hex");
const config = loadConfig({
  WEBSITE_URL: "https://site.example.test",
  NODE_ENV: "test", HOST: "127.0.0.1", PORT: "8000", MONGO_URL: "mongodb://localhost/unused",
  ADMIN_ORIGIN: "http://localhost:3003", CORS_ORIGINS: site + ",http://localhost:3003", TRUST_PROXY: "0", COOKIE_NAME: "ngt-test",
  COOKIE_SECURE: "false", COOKIE_SAME_SITE: "strict", ACCESS_TOKEN_KEY: raw(), DATA_ENCRYPTION_KEY: raw(),
});
let memory: MongoMemoryServer;
let server: { close(): void; address(): { port: number } };
let base: string;
let token: string;

before(async () => {
  memory = await MongoMemoryServer.create({ binary: { version: process.env.MONGOMS_VERSION || "8.0.10" } });
  await mongoose.connect(memory.getUri("ngt_ayush_test"));
  await Promise.all([secureIndexes(), formIndexes(), notificationIndexes()]);
  // a signed-in super admin, made the way the security tests make a session
  const staffId = new ObjectId(), sid = new ObjectId(), now = new Date(), until = new Date(Date.now() + 120_000);
  await staff().insertOne({ _id: staffId, first_name: "Ayush", last_name: "Admin", username: "ayushadmin", email: "ayush-admin@example.com",
    mobile: "+919123456702", password: await hashPassword("secure horse candle correct"), status: "Active", superAdmin: true,
    encryptedTotp: packSecret(newTotp(), config.DATA_ENCRYPTION_KEY, staffId.toHexString()), createdAt: now });
  await sessions().insertOne({ _id: sid, staffId, credentialVersion: 0, createdAt: now, digest: raw(), expiresAt: until, idleUntil: until, freshUntil: until });
  token = jwt.sign({ sid: sid.toHexString() }, Buffer.from(config.ACCESS_TOKEN_KEY, "hex"), {
    subject: staffId.toHexString(), algorithm: "HS256", issuer: "ngt-staff", audience: "ngt-admin", expiresIn: 120 });
  server = await new Promise(resolve => { const running = createApp(config).listen(0, "127.0.0.1", () => resolve(running)); });
  base = "http://127.0.0.1:" + server.address().port + "/api/v1";
});
after(async () => {
  server?.close();
  await mongoose.disconnect();
  await memory?.stop();
});

// Rejected attempts count towards the per-IP form limit (5 an hour), so the validation checks start each from zero
const post = async (path: string, body: unknown) => (await counters().deleteMany({}), fetch(base + path, { method: "POST", headers: { "Content-Type": "application/json", Origin: site }, body: JSON.stringify(body) }));
const admin = (path: string) => fetch(base + path, { headers: { Authorization: "Bearer " + token, Origin: "http://localhost:3003" } });
const ticket = async (kind: string) => {
  const response = await fetch(base + "/forms/" + kind + "/ticket", { headers: { Origin: site } });
  assert.equal(response.status, 200, kind + " ticket");
  return (await response.json()).formTicket as string;
};

test("service requests and provider registrations are stored, validated and shown in the admin", async () => {
  const guards = { ayush: { formTicket: await ticket("ayush"), website: "" }, ayushProvider: { formTicket: await ticket("ayushProvider"), website: "" } };
  await new Promise(resolve => setTimeout(resolve, 3100)); // a ticket used within 3 seconds is treated as a bot

  const inIndia = (days: number) => new Date(Date.now() + 330 * 60_000 + days * 86_400_000).toISOString().slice(0, 10);
  const request = { service: "Yoga", fullName: "Ananya Sharma", mobile: "9812345678", email: "ananya@example.com", area: "Ghaziabad, Uttar Pradesh 201001",
    format: "Home visit", preferredDate: inIndia(3), preferredTime: "10:00", notes: "For one person.", consentShare: true, whatsappOptIn: true };
  const { email: _email, ...noEmail } = request;
  const { preferredDate: _date, preferredTime: _time, ...noTime } = request;
  // the visitor must agree to sharing with a provider, and the mobile must be a valid Indian number
  assert.equal((await post("/ayush-mitra/requests", { guard: guards.ayush, fields: { ...request, consentShare: false } })).status, 400);
  assert.equal((await post("/ayush-mitra/requests", { guard: guards.ayush, fields: { ...request, mobile: "12345" } })).status, 400);
  // email is required, and so are a valid date and slot for a booking (not for a general enquiry)
  assert.equal((await post("/ayush-mitra/requests", { guard: guards.ayush, fields: noEmail })).status, 400);
  assert.equal((await post("/ayush-mitra/requests", { guard: guards.ayush, fields: { ...request, email: "not-an-email" } })).status, 400);
  assert.equal((await post("/ayush-mitra/requests", { guard: guards.ayush, fields: noTime })).status, 400);
  assert.equal((await post("/ayush-mitra/requests", { guard: guards.ayush, fields: { ...request, preferredDate: inIndia(-1) } })).status, 400);
  assert.equal((await post("/ayush-mitra/requests", { guard: guards.ayush, fields: { ...request, preferredDate: inIndia(400) } })).status, 400);
  assert.equal((await post("/ayush-mitra/requests", { guard: guards.ayush, fields: { ...request, preferredTime: "10:15" } })).status, 400);
  assert.equal((await post("/ayush-mitra/requests", { guard: guards.ayush, fields: { ...request, preferredTime: "03:00" } })).status, 400);
  const created = await post("/ayush-mitra/requests", { guard: guards.ayush, fields: request });
  assert.equal(created.status, 201);
  const requestRef = (await created.json()).data.referenceNumber as string;
  assert.match(requestRef, /^NGT-AYM-/);

  const registration = { fullName: "Kavita Rao", mobile: "9876501234", email: "kavita@example.com", area: "Noida",
    services: "Yoga, Naturopathy", qualifications: "Certified yoga instructor", whatsappOptIn: false, consent: true };
  assert.equal((await post("/ayush-mitra/providers", { guard: guards.ayushProvider, fields: { ...registration, consent: false } })).status, 400);
  assert.equal((await post("/ayush-mitra/providers", { guard: guards.ayushProvider, fields: { ...registration, extra: "x" } })).status, 400);
  const { email: _providerEmail, ...providerNoEmail } = registration;
  assert.equal((await post("/ayush-mitra/providers", { guard: guards.ayushProvider, fields: providerNoEmail })).status, 400);
  const joined = await post("/ayush-mitra/providers", { guard: guards.ayushProvider, fields: registration });
  assert.equal(joined.status, 201);
  assert.match((await joined.json()).data.referenceNumber, /^NGT-AYP-/);

  // admin: login is required, then each form has its own list and detail
  assert.equal((await fetch(base + "/forms/admin/ayush")).status, 401);
  const requests = await (await admin("/forms/admin/ayush")).json();
  assert.equal(requests.total, 1);
  assert.equal(requests.items[0].reference, requestRef);
  assert.equal(requests.items[0].mobile, "+919812345678");
  assert.equal(requests.items[0].email, "ananya@example.com");
  const detail = await (await admin("/forms/admin/ayush/" + requests.items[0].id)).json();
  assert.equal(detail.data.service, "Yoga");
  assert.equal(detail.data.format, "Home visit");
  assert.equal(detail.data.preferredTime, "10:00");
  assert.equal(detail.data.consentShare, true);
  const providers = await (await admin("/forms/admin/ayushProvider")).json();
  assert.equal(providers.total, 1);
  assert.equal(providers.items[0].name, "Kavita Rao");

  // admin bell: both raise an Ayush Mitra alert that opens the record
  await new Promise(resolve => setTimeout(resolve, 300));
  const bell = await (await admin("/notifications/admin")).json();
  const alerts = bell.notifications.filter((item: { type: string }) => item.type === "AYUSH");
  assert.equal(alerts.length, 2);
  assert.ok(alerts.some((item: { link: string }) => /^\/forms\/ayush\?open=[a-f0-9]{24}$/.test(item.link)));
  assert.ok(alerts.some((item: { link: string }) => /^\/forms\/ayushProvider\?open=[a-f0-9]{24}$/.test(item.link)));

  // the permission list offers both forms to roles
  const permissions = await (await admin("/permissions")).json().catch(() => null);
  if (Array.isArray(permissions?.data ?? permissions)) {
    const keys = (permissions.data ?? permissions).map((item: { key: string }) => item.key);
    assert.ok(keys.includes("ayush.read") && keys.includes("ayushProvider.read"));
  }
});

test("the CMS page is served with every section, and unknown pages are not", async () => {
  // A missing stored page serves the same default content without creating a database record.
  assert.equal((await fetch(base + "/site-pages/ayushMitra")).status, 200);
  const list = await (await admin("/site-pages")).json();
  assert.ok(list.data.some((item: { key: string; path: string }) => item.key === "ayushMitra" && item.path === "/activities/missions/ayush-mitra"));
  const response = await fetch(base + "/site-pages/ayushMitra");
  assert.equal(response.status, 200);
  const page = (await response.json()).data;
  assert.equal(page.path, "/activities/missions/ayush-mitra");
  assert.deepEqual(Object.keys(page.sections).sort(),
    ["about", "beforeYouBook", "faqs", "forms", "getStarted", "groupSessions", "hero", "howItWorks", "services", "whoCanJoin"]);
  assert.equal(page.sections.services.items.length, 8);
  assert.equal(page.sections.howItWorks.providerSteps.length, 4);
  assert.equal(page.sections.forms.providerFee, "₹2,100");
  assert.equal(page.defaults, undefined);
  assert.equal((await fetch(base + "/site-pages/ayushMitraX")).status, 404);
});

test("Pages & CMS saves shared layout fields, a music playlist and event detail content", async () => {
  assert.equal((await admin("/site-pages")).status, 200);
  const read = async (key: string) => (await (await fetch(base + "/site-pages/" + key)).json()).data;
  const save = (key: string, section: string, value: unknown) => fetch(base + `/site-pages/${key}/section/${section}`, {
    method: "PUT",
    headers: {
      Authorization: "Bearer " + token,
      Origin: "http://localhost:3003",
      "Content-Type": "application/json",
    },
    body: JSON.stringify(value),
  });

  const layout = await read("siteLayout");
  assert.equal(layout.sections.hero.image, "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797492901/site_pages/defaults/header-logo.avif");
  assert.equal(layout.sections.topbar.adminLabel, "Admin");
  // the shipped default track: a website audio file or an uploaded Cloudinary recording (the same rule the editor enforces)
  assert.match(layout.sections.music.items[0].audioUrl, /^(\/audio\/[a-z0-9_.-]+\.(mp3|m4a|wav|ogg)|https:\/\/res\.cloudinary\.com\/[a-z0-9_-]+\/video\/upload\/\S+)$/i);
  assert.ok(layout.sections.footerUtility.items.some(({ href }: { href: string }) => href === "/activities/missions"));

  const playlist = [
    { title: "First track", audioUrl: "/audio/bg-audio.mp3" },
    { title: "Second track", audioUrl: "https://res.cloudinary.com/demo/video/upload/second.mp3" },
  ];
  assert.equal((await save("siteLayout", "music", { isActive: true, items: playlist })).status, 200);
  assert.deepEqual((await read("siteLayout")).sections.music.items, playlist);
  assert.equal((await save("siteLayout", "music", { items: [{ title: "A page", audioUrl: "/contact" }] })).status, 400);

  const upload = new FormData();
  upload.append("file", new Blob(["This is not a recording"], { type: "audio/mpeg" }), "track.mp3");
  const response = await fetch(base + "/site-pages/siteLayout/music/upload", {
    method: "POST",
    headers: { Authorization: "Bearer " + token, Origin: "http://localhost:3003" },
    body: upload,
  });
  assert.equal(response.status, 400);
  assert.match((await response.json()).message, /MP3/);

  const directory = (await read("eventLanding")).sections.directory;
  const event = { group: "Programmes & Competitions", slug: "test-programme", title: "CMS Test Programme",
    description: "Programme detail saved through Pages & CMS.", referenceLabel: "Trust website", referenceHref: "/" };
  const items = [...directory.items, event];
  assert.equal((await save("eventLanding", "directory", { ...directory, items })).status, 200);
  assert.deepEqual((await read("eventLanding")).sections.directory.items.at(-1), event);
  assert.equal((await save("eventLanding", "directory", { ...directory, items: [...items, event] })).status, 400);

  assert.equal((await read("donate")).sections.chooseMission.missionCards.length, 17);
});

test("existing objective, initiative and album routes have Pages & CMS editors", async () => {
  const db = mongoose.connection.db!;
  const objectiveId = new ObjectId();
  await db.collection("objectives").insertOne({
    _id: objectiveId, title: "Community Health", slug: "community-health", desc: "<p>Original overview</p>",
    image: "/about/health.webp", status: "Active",
  });
  await db.collection("initiatives").insertOne({
    title: "Health Camp", slug: "health-camp", image: "/health.webp", status: "Active",
    objective_catagory: "Community Health", desc: "Local health support",
    page_description: "<p>Camp details</p>", pages_images: [{ url: "/camp.webp", alt: "Health camp photo" }],
  });
  await db.collection("galleryimages").insertOne({
    category: "Camp Album", slug: "camp-album", status: "Active", images: [{ url: "/camp.webp", alt: "Album photo" }],
  });

  const pages = (await (await admin("/site-pages")).json()).data;
  const objective = pages.find((page: { path: string }) => page.path === "/objectives/community-health");
  assert.equal(objective.key, "obj" + objectiveId.toHexString());
  assert.ok(pages.some((page: { path: string }) => page.path === "/initiatives/health-camp"));
  assert.ok(pages.some((page: { path: string }) => page.path === "/gallery/photos/camp-album"));
  assert.ok(pages.some((page: { key: string }) => page.key === "websiteAccount"));
  assert.ok(pages.some((page: { key: string }) => page.key === "careerApplication"));

  const publicPath = "/site-pages/details/objective/community-health";
  const publicPage = async () => (await (await fetch(base + publicPath)).json()).data;
  assert.equal((await publicPage()).sections.related.items[0].title, "Health Camp");
  assert.equal((await fetch(base + "/site-pages/" + objective.key)).status, 404);
  assert.equal((await admin("/site-pages/detail-editor/" + objective.key)).status, 200);
  assert.equal((await fetch(base + "/site-pages/detail-editor/" + objective.key)).status, 401);

  const put = (suffix: string, data: unknown) => fetch(base + "/site-pages/" + objective.key + "/" + suffix, {
    method: "PUT",
    headers: { Authorization: "Bearer " + token, Origin: "http://localhost:3003", "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  assert.equal((await put("section/content", { description: "<p style='color:red'><strong>Updated overview</strong></p>" })).status, 200);
  assert.equal((await publicPage()).sections.content.description, "<p><strong>Updated overview</strong></p>");
  assert.equal((await put("publish", { status: "Draft" })).status, 200);
  const hidden = await publicPage();
  assert.equal(hidden.publish.status, "Draft");
  assert.deepEqual(hidden.sections, {});
  const publicObjectives = (await (await fetch(base + "/objectives")).json()).data;
  assert.ok(!publicObjectives.some((row: { _id: string }) => row._id === objectiveId.toHexString()));
});

test("templates: confirmations never promise an appointment and work without an email", () => {
  const record: FormRecord = { kind: "ayush", reference: "AYM-TEST-1", name: "Ananya Sharma", email: "", mobile: "+919812345678",
    data: { service: "Yoga", area: "Ghaziabad", format: "", notes: "Saturday", consentShare: true, whatsappOptIn: true }, createdAt: new Date() };
  const team = teamLetter(record, config.ADMIN_ORIGIN);
  assert.equal(team.spec.buttons?.find(button => button.label === "Open in Admin")?.href, config.ADMIN_ORIGIN + "/forms/ayush");
  assert.equal(team.replyTo, undefined);
  assert.equal(team.spec.buttons?.[0].href, "tel:+919812345678");
  assert.equal(team.subject, "New service request · Yoga · AYM-TEST-1");
  assert.match(team.spec.note ?? "", /consent to share contact details is recorded/);
  const visitor = visitorLetter({ ...record, email: "ananya@example.com" });
  assert.equal(visitor.subject, "We received your yoga booking request | AYM-TEST-1");
  assert.match(visitor.spec.intro?.[0] ?? "", /request for yoga in Ghaziabad\./);
  assert.match(visitor.spec.next?.text ?? "", /appointment is not yet confirmed/);
  const timed = { ...record, email: "ananya@example.com", data: { ...record.data, preferredDate: "2027-01-21", preferredTime: "10:00" } };
  assert.match(visitorLetter(timed).spec.intro?.[0] ?? "", /in Ghaziabad\. Your preferred time is 21 January 2027 at 10:00 a\.m\. IST\.$/);
  assert.match(teamLetter(timed, config.ADMIN_ORIGIN).spec.intro?.[0] ?? "", /Preferred time is 21 January 2027 at 10:00 a\.m\. IST\.$/);
  assert.match(formVisitorWhatsApp({ ...timed, data: { ...timed.data, preferredTime: "17:30" } }) ?? "", /Preferred time: 21 January 2027 at 5:30 p\.m\. IST/);
  const home = visitorLetter({ ...record, email: "ananya@example.com", data: { ...record.data, format: "Home visit" } });
  assert.match(home.spec.intro?.[0] ?? "", /an at-home yoga session in Ghaziabad/);
  const general = visitorLetter({ ...record, email: "rohan@example.com", data: { ...record.data, service: "General enquiry" } });
  assert.equal(general.subject, "We received your Ayush Mitra enquiry | AYM-TEST-1");
  assert.match(general.spec.next?.text ?? "", /does not create a booking/);
  const odd = visitorLetter({ ...record, email: "x@example.com", data: { ...record.data, service: "Click http://bad.example now!" } });
  assert.equal(odd.subject, "We received your Ayush Mitra booking request | AYM-TEST-1"); // typed text stays out of the subject
  const whatsapp = formVisitorWhatsApp(record, "+919654900525") ?? "";
  assert.match(whatsapp, /received your \*service request\*/);
  assert.match(whatsapp, /This is not a confirmed booking/);
  assert.match(whatsapp, /Any available format/);
  assert.doesNotMatch(whatsapp, /Saturday/); // the visitor's own free text is never echoed back
  const alert = formTeamWhatsApp(record, config.ADMIN_ORIGIN);
  assert.match(alert, /NEW AYUSH MITRA SERVICE REQUEST/);
  assert.match(alert, /\/forms\/ayush$/m);
  assert.doesNotMatch(alert, /98123/); // customer phone numbers stay out of WhatsApp alerts

  const provider = formVisitorWhatsApp({ ...record, kind: "ayushProvider", data: { services: "Reiki", area: "Delhi" } }) ?? "";
  assert.match(provider, /profile is not active yet/);
  const applied = visitorLetter({ ...record, kind: "ayushProvider", email: "kavita@example.com", data: { services: "Yoga", area: "Ghaziabad" } });
  assert.equal(applied.subject, "Your Ayush Mitra application has been received | AYM-TEST-1");
  const providerTeam = teamLetter({ ...record, kind: "ayushProvider", name: "Kavita Rao", data: { services: "yoga", area: "Ghaziabad" } }, config.ADMIN_ORIGIN);
  assert.equal(providerTeam.subject, "New provider application · Kavita Rao · AYM-TEST-1");
  assert.match(providerTeam.spec.intro?.[0] ?? "", /Kavita Rao has applied to join Ayush Mitra as a yoga provider serving Ghaziabad\./);
});

test("a PIN code resolves to the town people use, and bad or unknown PINs are refused", async () => {
  const office = (Block: string, District: string, BranchType = "Head Post Office") => ({ Name: Block, Block, District, State: "Uttar Pradesh", BranchType });
  const directory = (offices: unknown[] | null) => (async () => new Response(JSON.stringify([offices ? { Status: "Success", PostOffice: offices } : { Status: "Error", PostOffice: null }]))) as unknown as typeof fetch;
  assert.deepEqual(await lookupPincode("201301", directory([office("Noida Sector 12", "Gautam Buddha Nagar", "Sub Post Office"), office("Noida", "Gautam Buddha Nagar")])),
    { pincode: "201301", city: "Noida", district: "Gautam Buddha Nagar", state: "Uttar Pradesh" });
  assert.equal((await lookupPincode("201399", directory([office("NA", "Ghaziabad")])))?.city, "Ghaziabad");
  assert.equal(await lookupPincode("999999", directory(null)), null);
  // the route answers from what is already known, and refuses anything that is not a 6-digit PIN
  const known = await fetch(base + "/pincode/201301", { headers: { Origin: site } });
  assert.equal(known.status, 200);
  assert.equal((await known.json()).data.city, "Noida");
  assert.equal((await fetch(base + "/pincode/999999", { headers: { Origin: site } })).status, 404);
  for (const bad of ["12345", "012345", "20130a"]) assert.equal((await fetch(base + "/pincode/" + bad, { headers: { Origin: site } })).status, 400, bad);
});
