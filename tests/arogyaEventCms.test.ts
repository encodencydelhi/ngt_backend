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
import { eventMessageList, festivalTeamAlert, sampleEventMessage } from "../src/secure/eventMessages.ts";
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
  // the approved attendee window opens on 1 January 2027; this test runs inside it
  assert.equal((await updateFestivalSection("attendeeRegistration", { items: [{ title: session, sessionId }], opensAt: "2020-01-01T00:00:00+05:30" })).status, 200);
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
    screener: "https://vimeo.com/123456789", screenerPassword: "screening only", permission: true,
  };
  const attendee = {
    submissionType: "attendee", name: "Screening Tester", email: "attendee@example.test", phone: "9123456790", city: "Noida", sessionId,
  };
  assert.equal((await send({ ...film, registrationReference: "wrong-ref" }, "192.0.2.21")).status, 400);
  assert.equal((await send({ ...film, category: "Retired Category" })).status, 400);
  assert.equal((await send({ ...film, permission: false })).status, 400);
  // Screeners are YouTube, Vimeo or Google Drive links with a path
  assert.equal((await send({ ...film, screener: "https://example.test/screening" }, "192.0.2.21")).status, 400);
  const savedFilm = await send(film);
  assert.equal(savedFilm.status, 201);
  const { data: filmReceipt } = await savedFilm.json();
  const repeat = await send(film, "192.0.2.21");
  assert.equal(repeat.status, 201);
  assert.equal((await repeat.json()).data.referenceNumber, filmReceipt.referenceNumber);
  const savedAttendee = await send(attendee);
  assert.equal(savedAttendee.status, 201);
  // Visitors from outside India give a country code; it is stored as +<code><number>
  const abroad = await send({ ...attendee, name: "Overseas Tester", email: "overseas@example.test", phone: "+44 7700 900123", whatsappOptIn: true }, "192.0.2.23");
  assert.equal(abroad.status, 201);
  assert.equal((await send({ ...attendee, email: "short@example.test", phone: "+44 12" }, "192.0.2.23")).status, 400);
  assert.equal((await updateFestivalSection("attendeeRegistration", { opensAt: "", closesAt: "2000-01-01T12:00:00+05:30" })).status, 200);
  assert.equal((await send(attendee)).status, 403);

  const inbox = "/forms/admin/contact";
  const query = "?topic=" + encodeURIComponent(festivalTopic);
  assert.equal((await fetch(api + inbox + query)).status, 401);
  const { items, total } = await (await admin(inbox + query)).json();
  assert.equal(total, 3);
  assert.ok(items.every((item: { data?: unknown }) => item.data === undefined));
  // The general Contact inbox does not mix in festival entries; they have their own page
  const general = await (await admin(inbox)).json();
  assert.ok(general.items.every((item: { email: string }) => ![film.email, attendee.email, "overseas@example.test"].includes(item.email)));
  const filmItem = items.find((item: { reference: string }) => item.reference === filmReceipt.referenceNumber);
  const { data: filmDetails } = await (await admin(inbox + "/" + filmItem.id)).json();
  assert.equal(filmDetails.category, category);
  assert.equal(filmDetails.duration, 4.5);
  // The password is never part of the record view; a reviewer reveals it on its own audited action
  assert.equal(filmDetails.screenerPassword, undefined);
  const filmRecord = await (await admin(inbox + "/" + filmItem.id)).json();
  assert.equal(filmRecord.hasScreenerPassword, true);
  const reveal = "/admin/film-festival/submissions/" + filmItem.id + "/screener-password";
  assert.equal((await fetch(api + reveal, { method: "POST" })).status, 401);
  const revealed = await admin(reveal, "POST", {});
  assert.equal(revealed.status, 200);
  assert.equal((await revealed.json()).screenerPassword, film.screenerPassword);
  assert.ok(await mongoose.connection.db!.collection("ngt_audit_events").findOne({ action: "FILM_SCREENER_PASSWORD_VIEWED", entityId: filmItem.id }));
  const storedFilm = await mongoose.connection.db!.collection("ngt_public_intake").findOne({ reference: filmReceipt.referenceNumber });
  assert.match(storedFilm?.encryptedScreenerPassword, /^v1\./);
  assert.equal(storedFilm?.data.screenerPassword, undefined);
  assert.ok(!storedFilm?.data.message.includes(film.screenerPassword));
  const attendeeItem = items.find((item: { email: string }) => item.email === attendee.email);
  const { data: attendeeDetails } = await (await admin(inbox + "/" + attendeeItem.id)).json();
  assert.equal(attendeeDetails.session, session);
  assert.equal(attendeeDetails.sessionId, sessionId);
  const overseas = items.find((item: { email: string }) => item.email === "overseas@example.test");
  assert.equal(overseas.mobile, "+447700900123");

  // Handoff A04: the organiser confirms or waitlists; the decision is saved on the record and the approved message goes out
  const decide = (body: unknown) => admin("/admin/film-festival/submissions/" + attendeeItem.id + "/decision", "POST", body);
  const attendeeRecord = await (await admin(inbox + "/" + attendeeItem.id)).json();
  assert.equal((await decide({ decision: "confirmed", version: attendeeRecord.version, sessionDetails: "Top 10 screening, 20 August 2027" })).status, 400);
  assert.equal((await decide({ decision: "confirmed", version: attendeeRecord.version, sessionDetails: "Top 10 screening, 20 August 2027",
    instructionsLink: "http://example.test/entry" })).status, 400);
  const confirmed = await decide({ decision: "confirmed", version: attendeeRecord.version, sessionDetails: "Top 10 screening, 20 August 2027",
    instructionsLink: "https://namogange.org/event/arogya-film-festival#experience" });
  assert.equal(confirmed.status, 200);
  const decided = await confirmed.json();
  assert.equal(decided.data.attendeeDecision.decision, "confirmed");
  assert.equal(decided.status, "IN_PROGRESS");
  assert.equal((await decide({ decision: "waitlisted", version: attendeeRecord.version, sessionDetails: "July screenings" })).status, 409);
  assert.equal((await decide({ decision: "confirmed", version: decided.version, sessionDetails: "Top 10 screening, 20 August 2027",
    instructionsLink: "https://namogange.org/event/arogya-film-festival#experience" })).status, 409);
  assert.equal((await admin("/admin/film-festival/submissions/" + filmItem.id + "/decision", "POST",
    { decision: "waitlisted", version: 0, sessionDetails: "July screenings" })).status, 404);

  // Verified registrations are listed for staff
  const registrations = await (await admin(registrationAdmin)).json();
  assert.ok(registrations.items.some((item: { email: string; reference: string }) => item.email === registration.email && item.reference === registration.reference));
  assert.equal(filmDetails.rightsDeclarationVersion, "2027-01");
  assert.equal((await admin(registrationAdmin, "PUT", { ...registration, active: false })).status, 200);
  assert.equal((await send({ ...film, title: "Another film" }, "192.0.2.21")).status, 400);
});

test("the yoga championship has one CMS page and one enquiry desk (TGMY)", async () => {
  // The championship page reads only "grandMasterOfYoga"; enquiries and update requests go to /tgmy/enquiries and /tgmy/updates
  assert.notEqual((await fetch(api + "/site-pages/grandMasterYoga")).status, 200);
  const headers = { Origin: origin, "Content-Type": "application/json", "X-Forwarded-For": "192.0.2.24" };
  const retired = await fetch(api + "/grand-master-of-yoga/enquiries", { method: "POST", headers, body: JSON.stringify({ guard: {}, fields: {} }) });
  assert.equal(retired.status, 404);
  const { formTicket } = await (await fetch(api + "/forms/tgmyUpdate/ticket", { headers })).json();
  await setTimeout(3050);
  const update = await fetch(api + "/tgmy/updates", { method: "POST", headers, body: JSON.stringify({ guard: { formTicket }, fields: {
    fullName: "Yoga Tester", email: "yoga@example.test", mobile: "9123456793", cityState: "New Delhi", whatsappOptIn: true, consent: true,
  } }) });
  assert.equal(update.status, 201);
});

test("renders every event message with the shared email branding and authenticated sample previews", async () => {
  const templates = eventMessageList();
  // TGMY's messages live in src/secure/tgmy/messages.ts; the event list holds the festival's
  assert.equal(templates.filter(({ id }) => id.startsWith("TGMY-")).length, 0);
  assert.equal(templates.filter(({ id }) => id.startsWith("AFF-")).length, 6);
  for (const { id } of templates) {
    const { letter, whatsapp } = sampleEventMessage(id as Parameters<typeof sampleEventMessage>[0]);
    const { html, text } = renderEmail(letter.spec);
    const sources = [...html.matchAll(/<img src="([^"]+)"/g)].map(match => match[1]);
    assert.equal(sources.length, 2);
    assert.match(sources[0], /^https:\/\/res\.cloudinary\.com\/[^/]+\/image\/upload\/v\d+\/namo-gange\/email-assets\/ngt-logo-[a-f0-9]+\.png$/);
    assert.match(sources[1], /^https:\/\/res\.cloudinary\.com\/[^/]+\/image\/upload\/f_png\/v\d+\/namo-gange\/email-assets\/ngt-diya-[a-f0-9]+\.png$/);
    assert.match(html, /#A94328/);
    assert.doesNotMatch(letter.subject + html + text + whatsapp, /\{\{/);
  }
  const endpoint = "/admin/event-templates";
  assert.equal((await fetch(api + endpoint)).status, 401);
  assert.equal((await admin(endpoint)).status, 200);
  const { subject, html, whatsapp } = await (await admin(endpoint + "/AFF-03/preview")).json();
  assert.match(subject, /Screening place confirmed/);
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
  assert.match(mime, /\/email-assets\/ngt-logo-/);
  assert.match(mime, /\/email-assets\/ngt-diya-/);
  assert.doesNotMatch(mime, /Content-Disposition:|Content-ID:|Content-Type: multipart\/(related|mixed)|Content-Type: image\//i);
});

test("the festival desk alert carries the entry details but no contact details or screener", () => {
  const data = { submissionType: "film", title: "Film test", category: "Documentary", duration: 4.5, language: "Hindi", city: "Delhi",
    registrationReference: "QA-FILM-2027", screener: "https://vimeo.com/123456789", email: "filmmaker@example.test", phone: "+919123456789", name: "Festival Tester" };
  const { letter, whatsapp } = festivalTeamAlert({ reference: "NGT-ENQ-TEST", createdAt: new Date("2027-01-10T05:00:00Z"), data },
    "https://admin.example.test/film-festival-submissions?open=1");
  const { html, text } = renderEmail(letter.spec);
  const all = letter.subject + html + text + whatsapp;
  assert.match(letter.subject, /New Arogya Film Festival film submission \| NGT-ENQ-TEST/);
  for (const value of ["Film test", "Documentary", "4.5 minutes", "QA-FILM-2027", "https://admin.example.test/film-festival-submissions?open=1"]) assert.ok(all.includes(value), value);
  for (const secret of ["filmmaker@example.test", "9123456789", "Festival Tester", "vimeo.com"]) assert.ok(!all.includes(secret), secret);
});
