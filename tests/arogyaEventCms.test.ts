import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { setTimeout } from "node:timers/promises";
import jwt from "jsonwebtoken";
import { ObjectId } from "mongodb";
import mongoose from "mongoose";
import nodemailer from "nodemailer";
import { MongoMemoryServer } from "mongodb-memory-server";
import { loadConfig } from "../src/secure/env.ts";
import { hashPassword, newTotp, packSecret } from "../src/secure/crypto.ts";
import { formIndexes } from "../src/secure/forms.ts";
import { eventMessageList, sampleEventMessage } from "../src/secure/eventMessages.ts";
import { renderEmail } from "../src/secure/emailLayout.ts";
import { sessions, staff } from "../src/secure/store.ts";
// @ts-expect-error The Express entry point is JavaScript.
import { createApp } from "../server.js";

const key = "arogyaSangoshthi";
const pagePath = "/event/arogya-sangoshthi";
const sangoshthiHeroImage = "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797249251/site_pages/defaults/event/arogya-sangoshthi/hero-panel.webp";
const endpoint = "/site-pages/" + key;
const origin = "http://localhost:3003";
const tokenKey = randomBytes(32).toString("hex");
const config = loadConfig({
  NODE_ENV: "test", HOST: "127.0.0.1", PORT: "8000", MONGO_URL: "mongodb://localhost/unused",
  ADMIN_ORIGIN: origin, CORS_ORIGINS: origin, TRUST_PROXY: "127.0.0.1", COOKIE_NAME: "ngt-arogya-test",
  COOKIE_SECURE: "false", COOKIE_SAME_SITE: "strict", ACCESS_TOKEN_KEY: tokenKey,
  DATA_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
});
let memory: MongoMemoryServer;
let server: { close(): void; address(): { port: number } };
let api: string;
let token: string;

const pages = () => mongoose.connection.db!.collection("ngt_site_pages");

before(async () => {
  memory = await MongoMemoryServer.create({ binary: { version: process.env.MONGOMS_VERSION || "8.0.10" } });
  await mongoose.connect(memory.getUri("ngt_arogya_test"));
  await formIndexes();
  const staffId = new ObjectId();
  const sessionId = new ObjectId();
  const now = new Date();
  const until = new Date(now.getTime() + 120_000);
  await staff().insertOne({
    _id: staffId, first_name: "CMS", last_name: "Tester", username: "cms-tester", email: "cms@example.test",
    mobile: "+919123456702", password: await hashPassword("A test account password"), status: "Active", superAdmin: true,
    encryptedTotp: packSecret(newTotp(), config.DATA_ENCRYPTION_KEY, staffId.toHexString()), createdAt: now,
  });
  await sessions().insertOne({
    _id: sessionId, staffId, credentialVersion: 0, createdAt: now, digest: randomBytes(32).toString("hex"),
    expiresAt: until, idleUntil: until, freshUntil: until,
  });
  token = jwt.sign({ sid: sessionId.toHexString() }, Buffer.from(tokenKey, "hex"), {
    subject: staffId.toHexString(), algorithm: "HS256", issuer: "ngt-staff", audience: "ngt-admin", expiresIn: 120,
  });
  server = await new Promise((resolve) => {
    const running = createApp(config).listen(0, "127.0.0.1", () => resolve(running));
  });
  api = "http://127.0.0.1:" + server.address().port + "/api/v1";
});

after(async () => {
  server?.close();
  await mongoose.disconnect();
  await memory?.stop();
});

function admin(path: string, method = "GET", body?: unknown) {
  return fetch(api + path, {
    method,
    headers: { Authorization: "Bearer " + token, Origin: origin, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

test("seeds and migrates the event, preserves admin edits and serves the new page definition", async () => {
  const seeded = await fetch(api + endpoint);
  assert.equal(seeded.status, 200);
  const { data } = await seeded.json();
  assert.equal(data.definition.sections.length, 10);
  assert.equal(data.sections.hero.upcomingDates, "19–21 August 2027");
  assert.equal(data.sections.galleryRecap.items.length, 5);
  assert.equal(data.sections.faq.items.length, 10);
  assert.deepEqual((await pages().findOne({ key }))?.sections, data.sections);

  const previousHero = {
    isActive: true, title: "Arogya Sangoshthi", upcomingDates: "19–21 February 2027",
    image: "/event/arogya-sangoshthi/seminar-panel.webp", outdatedField: "Old default",
  };
  await pages().updateOne({ key }, {
    $set: {
      "sections.hero": { ...previousHero, title: "Edited conference title" },
      "defaults.hero": previousHero,
    },
    $unset: { "sections.faq": "" },
  });

  const { data: migrated } = await (await fetch(api + endpoint)).json();
  assert.equal(migrated.sections.hero.title, "Edited conference title");
  assert.equal(migrated.sections.hero.upcomingDates, "19–21 August 2027");
  assert.equal(migrated.sections.hero.image, sangoshthiHeroImage);
  assert.equal(migrated.sections.hero.outdatedField, undefined);
  assert.equal(migrated.sections.faq.items.length, 10);
  const { data: reread } = await (await fetch(api + endpoint)).json();
  assert.deepEqual(reread.sections, migrated.sections);
  assert.equal(reread.updatedAt, migrated.updatedAt);
});

test("saves CMS content and SEO, validates administrator requests and resets to the supplied website content", async () => {
  const { data: page } = await (await admin(endpoint)).json();
  const newQuestion = { category: "Registration", question: "Can I check the test programme?", answer: "This is a saved CMS answer." };
  const changed = { ...page.sections.faq, items: [newQuestion, ...page.sections.faq.items] };
  assert.equal((await fetch(api + endpoint + "/section/faq", {
    method: "PUT", headers: { "Content-Type": "application/json", Origin: origin }, body: JSON.stringify(changed),
  })).status, 401);
  assert.equal((await admin(endpoint + "/section/faq", "PUT", { items: [] })).status, 400);
  assert.equal((await admin(endpoint + "/section/participation", "PUT", { deadlineDate: "2027-02-31" })).status, 400);
  assert.equal((await admin(endpoint + "/section/hero", "PUT", { primaryCtaHref: "javascript:void(0)" })).status, 400);
  assert.equal((await admin(endpoint + "/section/faq", "PUT", changed)).status, 200);
  assert.deepEqual((await pages().findOne({ key }))?.sections.faq.items[0], newQuestion);
  assert.deepEqual((await pages().findOne({ key }))?.sections.galleryRecap, page.sections.galleryRecap);

  const seo = {
    page_name: "Arogya Sangoshthi", page_path: pagePath, metaTitle: "Arogya Sangoshthi test",
    metaDescription: "Seminar information and registration.", open_graph: sangoshthiHeroImage,
  };
  const createdSeo = await admin("/seo/create", "POST", seo);
  assert.equal(createdSeo.status, 201);
  const { data: savedSeo } = await createdSeo.json();
  assert.equal(savedSeo.open_graph, seo.open_graph);
  assert.equal((await admin("/seo/" + savedSeo._id, "PUT", { ...seo, metaTitle: "Arogya Sangoshthi updated" })).status, 200);

  assert.equal((await admin(endpoint + "/publish", "PUT", { status: "Draft", visibility: "Private" })).status, 200);
  const { data: unpublished } = await (await fetch(api + endpoint)).json();
  assert.deepEqual(unpublished.sections, {});
  assert.deepEqual((await (await admin(endpoint)).json()).data.sections.faq.items[0], newQuestion);
  assert.equal((await admin(endpoint + "/publish", "PUT", { status: "Published", visibility: "Public" })).status, 200);

  const { data: defaults } = await (await admin(endpoint + "/defaults")).json();
  const { data: reset } = await (await admin(endpoint + "/reset", "POST")).json();
  assert.deepEqual(reset, defaults.sections);
  assert.equal((await pages().findOne({ key }))?.sections.faq.items.length, 10);
});

const festivalKey = "arogyaFilmFestival";
const festivalPath = "/event/arogya-film-festival";
const festivalEndpoint = "/site-pages/" + festivalKey;
const festivalSubmissions = "/arogya-film-festival/submissions";
const festivalTopic = "Arogya Film Festival";

async function updateFestivalSection(section: string, updates: Record<string, unknown>) {
  const { data: page } = await (await admin(festivalEndpoint)).json();
  return admin(festivalEndpoint + "/section/" + section, "PUT", { ...page.sections[section], ...updates });
}

test("seeds, lists and persists all festival CMS sections and exposes published content and SEO", async () => {
  const response = await fetch(api + festivalEndpoint);
  assert.equal(response.status, 200);
  const { data: page } = await response.json();
  assert.equal(page.path, festivalPath);
  assert.equal(page.definition.sections.length, 17);
  assert.equal(page.sections.upcoming.finaleDates, "19–21 August 2027");
  assert.equal(page.sections.categories.items.length, 5);
  assert.equal(page.sections.contact.attendeeFaqs.length, 5);

  const { data: listing } = await (await admin("/site-pages")).json();
  assert.ok(listing.some((item: { key: string }) => item.key === festivalKey));
  for (const { key: sectionKey } of page.definition.sections) {
    const saved = await admin(festivalEndpoint + "/section/" + sectionKey, "PUT", page.sections[sectionKey]);
    assert.equal(saved.status, 200, sectionKey + " defaults must save: " + await saved.text());
  }

  const heading = "Film Festival CMS headline";
  const faq = { question: "Where can I see the revised programme?", answer: "See the event timeline." };
  const image = "/event/arogya-film-festival/festival-screening.webp";
  assert.equal((await updateFestivalSection("hero", { title: heading, image })).status, 200);
  assert.equal((await updateFestivalSection("contact", { attendeeFaqs: [faq] })).status, 200);
  assert.equal((await updateFestivalSection("impact", { isActive: false })).status, 200);
  assert.equal((await updateFestivalSection("hero", { primaryHref: "javascript:void(0)" })).status, 400);
  assert.equal((await updateFestivalSection("hero", { bogus: "unexpected key" })).status, 400);
  assert.equal((await updateFestivalSection("filmSubmission", { closesAt: "2027-07-15T12:00:00Z" })).status, 400);
  assert.equal((await updateFestivalSection("filmSubmission", {
    opensAt: "2027-07-16T12:00:00+05:30", closesAt: "2027-07-15T12:00:00+05:30",
  })).status, 400);
  assert.equal((await updateFestivalSection("attendeeRegistration", {
    items: [{ title: "First", sessionId: "same" }, { title: "Second", sessionId: "same" }],
  })).status, 400);
  const unauthorized = await fetch(api + festivalEndpoint + "/section/hero", {
    method: "PUT", headers: { "Content-Type": "application/json", Origin: origin }, body: JSON.stringify({ title: "Rejected" }),
  });
  assert.equal(unauthorized.status, 401);

  const { data: publicPage } = await (await fetch(api + festivalEndpoint)).json();
  assert.equal(publicPage.sections.hero.title, heading);
  assert.equal(publicPage.sections.hero.image, image);
  assert.deepEqual(publicPage.sections.contact.attendeeFaqs, [faq]);
  assert.equal(publicPage.sections.contact.filmmakerFaqs.length, 5);
  assert.equal(publicPage.sections.impact.isActive, false);
  assert.deepEqual((await pages().findOne({ key: festivalKey }))?.sections, publicPage.sections);

  const seoPath = "/seo/page/" + encodeURIComponent(festivalPath);
  const { data: defaultSeo } = await (await fetch(api + seoPath)).json();
  assert.equal(defaultSeo.open_graph, "/event/arogya-film-festival/hero.webp");
  const created = await admin("/seo/create", "POST", {
    page_name: festivalTopic, page_path: festivalPath, metaTitle: heading,
    metaDescription: defaultSeo.metaDescription, open_graph: defaultSeo.open_graph,
  });
  assert.equal(created.status, 201, await created.text());
  const { data: savedSeo } = await (await fetch(api + seoPath)).json();
  assert.equal(savedSeo.metaTitle, heading);

  assert.equal((await admin(festivalEndpoint + "/publish", "PUT", { status: "Draft", visibility: "Private" })).status, 200);
  assert.deepEqual((await (await fetch(api + festivalEndpoint)).json()).data.sections, {});
  assert.equal((await (await admin(festivalEndpoint)).json()).data.sections.hero.title, heading);
  assert.equal((await admin(festivalEndpoint + "/publish", "PUT", { status: "Published", visibility: "Public" })).status, 200);

  const { data: defaults } = await (await admin(festivalEndpoint + "/defaults")).json();
  const { data: reset } = await (await admin(festivalEndpoint + "/reset", "POST")).json();
  assert.deepEqual(reset, defaults.sections);
});

test("validates festival entries against CMS choices and stores both types for authorized staff", async () => {
  const category = "CMS Documentary Category";
  const session = "CMS Evening Screening";
  const sessionId = "cms-evening-screening";
  const registration = { email: "filmmaker@example.test", reference: "QA-FILM-2027", active: true };
  assert.equal((await updateFestivalSection("categories", { items: [{ title: category, description: "Selected category." }] })).status, 200);
  assert.equal((await updateFestivalSection("attendeeRegistration", { items: [{ title: session, sessionId }] })).status, 200);
  const registrationAdmin = "/admin/film-festival/registrations";
  assert.equal((await admin(registrationAdmin, "PUT", registration)).status, 200);
  assert.equal((await admin(registrationAdmin, "PUT", { ...registration, email: "someone-else@example.test" })).status, 409);
  const headers = { Origin: origin, "Content-Type": "application/json", "X-Forwarded-For": "192.0.2.20" };
  const { formTicket } = await (await fetch(api + "/forms/contact/ticket", { headers })).json();
  assert.ok(formTicket);
  await setTimeout(3050);
  const send = (fields: unknown, address = "192.0.2.20") => fetch(api + festivalSubmissions, {
    method: "POST", headers: { ...headers, "X-Forwarded-For": address }, body: JSON.stringify({ guard: { formTicket }, fields }),
  });
  const film = {
    submissionType: "film", name: "Festival Tester", email: "filmmaker@example.test", phone: "9123456789", city: "Delhi",
    registrationReference: registration.reference,
    title: "Film test", category, duration: 4.5, language: "Hindi", synopsis: "A short film synopsis.",
    screener: "https://example.test/screening", screenerPassword: "screening only", permission: true,
  };
  const attendee = {
    submissionType: "attendee", name: "Screening Tester", email: "attendee@example.test", phone: "9123456790", city: "Noida", sessionId,
  };
  assert.equal((await send({ ...film, registrationReference: "wrong-ref" }, "192.0.2.21")).status, 400);
  assert.equal((await send({ ...film, category: "Retired Category" })).status, 400);
  assert.equal((await send({ ...film, permission: false })).status, 400);
  const savedFilm = await send(film);
  assert.equal(savedFilm.status, 201);
  const { data: filmReceipt } = await savedFilm.json();
  const repeat = await send(film, "192.0.2.21");
  assert.equal(repeat.status, 201);
  assert.equal((await repeat.json()).data.referenceNumber, filmReceipt.referenceNumber);
  const savedAttendee = await send(attendee);
  assert.equal(savedAttendee.status, 201);
  assert.equal((await updateFestivalSection("attendeeRegistration", { closesAt: "2000-01-01T12:00:00+05:30" })).status, 200);
  assert.equal((await send(attendee)).status, 403);

  const inbox = "/forms/admin/contact";
  const query = "?topic=" + encodeURIComponent(festivalTopic);
  assert.equal((await fetch(api + inbox + query)).status, 401);
  const { items, total } = await (await admin(inbox + query)).json();
  assert.equal(total, 2);
  assert.ok(items.every((item: { data?: unknown }) => item.data === undefined));
  const filmItem = items.find((item: { reference: string }) => item.reference === filmReceipt.referenceNumber);
  const { data: filmDetails } = await (await admin(inbox + "/" + filmItem.id)).json();
  assert.equal(filmDetails.category, category);
  assert.equal(filmDetails.duration, 4.5);
  assert.equal(filmDetails.screenerPassword, film.screenerPassword);
  const storedFilm = await mongoose.connection.db!.collection("ngt_public_intake").findOne({ reference: filmReceipt.referenceNumber });
  assert.match(storedFilm?.encryptedScreenerPassword, /^v1\./);
  assert.equal(storedFilm?.data.screenerPassword, undefined);
  assert.ok(!storedFilm?.data.message.includes(film.screenerPassword));
  const attendeeItem = items.find((item: { email: string }) => item.email === attendee.email);
  const { data: attendeeDetails } = await (await admin(inbox + "/" + attendeeItem.id)).json();
  assert.equal(attendeeDetails.session, session);
  assert.equal(attendeeDetails.sessionId, sessionId);
  assert.equal(filmDetails.rightsDeclarationVersion, "2027-01");
  assert.equal((await admin(registrationAdmin, "PUT", { ...registration, active: false })).status, 200);
  assert.equal((await send({ ...film, title: "Another film" }, "192.0.2.21")).status, 400);
});

test("stores yoga enquiries and opt-ins with real contact channels, and honours CMS visibility", async () => {
  const cms = "/site-pages/grandMasterYoga";
  const { data: page } = await (await fetch(api + cms)).json();
  assert.equal(page.path, "/event/grand-master-of-yoga");
  assert.equal(page.definition.sections.length, 2);
  const seo = await fetch(api + "/seo/page/" + encodeURIComponent(page.path));
  assert.equal((await seo.json()).data.open_graph, "/event/grand-master-of-yoga/hero.png");
  assert.equal((await admin(cms + "/section/hero", "PUT", { ...page.sections.hero, title: "CMS test title" })).status, 200);
  assert.equal((await (await fetch(api + cms)).json()).data.sections.hero.title, "CMS test title");
  const headers = { Origin: origin, "Content-Type": "application/json", "X-Forwarded-For": "192.0.2.22" };
  const { formTicket } = await (await fetch(api + "/forms/contact/ticket", { headers })).json();
  await setTimeout(3050);
  const enquiry = { name: "Yoga Tester", phone: "9123456793", city: "New Delhi", consent: true };
  const send = (fields: unknown) => fetch(api + "/grand-master-of-yoga/enquiries", {
    method: "POST", headers, body: JSON.stringify({ guard: { formTicket }, fields }),
  });
  assert.equal((await send({ ...enquiry, role: "Updates" })).status, 400);
  assert.equal((await send({ ...enquiry, role: "Updates", email: "yoga@example.test" })).status, 201);
  const response = await send({ ...enquiry, role: "Participant", message: "Question from a guardian." });
  assert.equal(response.status, 201);
  const { data: receipt } = await response.json();
  const inbox = "/forms/admin/contact";
  const { items } = await (await admin(inbox + "?topic=" + encodeURIComponent("The Grand Master of Yoga"))).json();
  assert.equal(items.length, 2);
  const row = items.find(({ reference }: { reference: string }) => reference === receipt.referenceNumber);
  assert.equal(row.email, "");
  assert.equal((await (await admin(inbox + "/" + row.id)).json()).data.ownerQueue, "TGMY Operations");
  assert.equal((await admin(cms + "/publish", "PUT", { visibility: "Private" })).status, 200);
  assert.deepEqual((await (await fetch(api + cms)).json()).data.sections, {});
  assert.equal((await send({ ...enquiry, role: "Participant", message: "Question after closure." })).status, 403);
});

test("renders every event message with the shared email branding and authenticated sample previews", async () => {
  const templates = eventMessageList();
  assert.equal(templates.filter(({ id }) => id.startsWith("TGMY-")).length, 26);
  assert.equal(templates.filter(({ id }) => id.startsWith("AFF-")).length, 4);
  for (const { id } of templates) {
    const { letter, whatsapp } = sampleEventMessage(id as Parameters<typeof sampleEventMessage>[0]);
    const { html, text } = renderEmail(letter.spec);
    const sources = [...html.matchAll(/<img src="([^"]+)"/g)].map(match => match[1]);
    assert.equal(sources.length, 2);
    assert.equal(sources[0], "https://namogange.org/logo.png");
    assert.match(sources[1], /^https:\/\/res\.cloudinary\.com\/[^/]+\/image\/upload\/f_png\/v\d+\/namo-gange\/email-assets\/ngt-diya-[a-f0-9]+\.png$/);
    assert.match(html, /#A94328/);
    assert.doesNotMatch(letter.subject + html + text + whatsapp, /\{\{/);
  }
  const endpoint = "/admin/event-templates";
  assert.equal((await fetch(api + endpoint)).status, 401);
  assert.equal((await admin(endpoint)).status, 200);
  const { subject, html, whatsapp } = await (await admin(endpoint + "/TGMY-20/preview")).json();
  assert.match(subject, /Participation enquiry received/);
  assert.match(html, /data:image\/png;base64/);
  assert.match(html, /data:image\/jpeg;base64/);
  assert.match(whatsapp, /QA-ENQ-2027/);
  assert.equal((await admin(endpoint + "/wrong/preview")).status, 404);
});

test("artwork is referenced in the email body without image attachments", async () => {
  const { letter } = sampleEventMessage("AFF-02");
  const email = renderEmail(letter.spec);
  const transport = nodemailer.createTransport({ streamTransport: true, buffer: true });
  const { message } = await transport.sendMail({
    from: "team@example.test", to: "recipient@example.test", subject: letter.subject, ...email,
  });
  assert.ok(Buffer.isBuffer(message));
  const mime = message.toString("utf8").replace(/=\r?\n/g, "");
  assert.match(mime, /Content-Type: multipart\/alternative/);
  assert.match(mime, /Content-Type: text\/html/);
  assert.match(mime, /https:\/\/namogange\.org\/logo\.png/);
  assert.match(mime, /\/email-assets\/ngt-diya-/);
  assert.doesNotMatch(mime, /Content-Disposition:|Content-ID:|Content-Type: multipart\/(related|mixed)|Content-Type: image\//i);
});
