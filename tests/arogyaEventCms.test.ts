import { initialBdweDelivery } from "../src/secure/bdweNotifications.ts";
import { initialAgDelivery } from "../src/secure/aviralGangaNotifications.ts";
import { initialMbmaDelivery } from "../src/secure/mbmaNotifications.ts";
import { initialNgtFarmsDelivery } from "../src/secure/ngtFarmsNotifications.ts";
import { initialPhweDelivery } from "../src/secure/phweNotifications.ts";
import { initialIhexDelivery } from "../src/secure/ihexNotifications.ts";
import { initialBoeDelivery } from "../src/secure/boeNotifications.ts";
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
import { createForms, formIndexes } from "../src/secure/forms.ts";
import { agritechIndexes, processAgritechEmail } from "../src/secure/agritech.ts";
import { agritechEvent } from "../src/secure/agritechEvent.ts";
import { editorialIndexes } from "../src/secure/editorial.ts";
import { fetchMediaLink } from "../src/secure/media/links.ts";
import agriForms from "../src/secure/agritechForms.json" with { type: "json" };
import { createAuth } from "../src/secure/auth.ts";
import { sanitizeRichHtml } from "../src/secure/richHtml.ts";
import { ipBlockGuard, ipLimitIndexes } from "../src/secure/ipLimits.ts";
import express from "express";
// @ts-expect-error The existing Agritech mailer is JavaScript.
import { buildStaffAgritechEmail } from "../src/utils/agritechMailer.js";
import { eventMessageList, festivalTeamAlert, sampleEventMessage } from "../src/secure/eventMessages.ts";
import { renderEmail } from "../src/secure/emailLayout.ts";
import { publicFestivalSections } from "../src/secure/festivalDetails.ts";
import { audits, roles, sessions, staff } from "../src/secure/store.ts";
// @ts-expect-error The Express entry point is JavaScript.
import { createApp } from "../server.js";

const key = "arogyaSangoshthi";
const pagePath = "/event/arogya-sangoshthi";
const sangoshthiHeroImage = "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797249251/site_pages/defaults/event/arogya-sangoshthi/hero-panel.webp";
const endpoint = "/site-pages/" + key;
const origin = "http://localhost:3003";
const tokenKey = randomBytes(32).toString("hex");
const config = loadConfig({
  WEBSITE_URL: "https://site.example.test",
  WEBSITE_URL_LOCAL: "http://preview.example.test:4100",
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
  await Promise.all([formIndexes(), agritechIndexes(), editorialIndexes()]);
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

test("reads defaults and migrations without writes, preserves admin edits and serves the new page definition", async () => {
  const seeded = await fetch(api + endpoint);
  assert.equal(seeded.status, 200);
  const { data } = await seeded.json();
  assert.equal(data.definition.sections.length, 10);
  assert.equal(data.sections.hero.upcomingDates, "19–21 August 2027");
  assert.equal(data.sections.galleryRecap.items.length, 5);
  assert.equal(data.sections.faq.items.length, 10);
  assert.equal(await pages().findOne({ key }), null);
  assert.equal((await admin(endpoint + "/section/hero", "PUT", data.sections.hero)).status, 200);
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
  assert.equal((await pages().findOne({ key }))?.sections.hero.upcomingDates, previousHero.upcomingDates);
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

  // Visitors get the values; editors get the {placeholders} they can type
  assert.equal(page.sections.upcoming.registrationDates, "1 January – 1 June 2027");
  assert.equal(page.sections.upcoming.deadline, "15 July 2027");
  assert.equal(page.sections.upcoming.feeRupees, 2500);
  assert.doesNotMatch(JSON.stringify(page.sections), /\{[a-zA-Z]+\}/);
  const { data: editorPage } = await (await admin(festivalEndpoint)).json();
  assert.equal(editorPage.sections.upcoming.registrationDates, "{registrationWindow}");
  assert.equal(editorPage.sections.upcoming.feeRupees, undefined);

  const { data: listing } = await (await admin("/site-pages")).json();
  assert.ok(listing.some((item: { key: string }) => item.key === festivalKey));
  for (const { key: sectionKey } of page.definition.sections) {
    const saved = await admin(festivalEndpoint + "/section/" + sectionKey, "PUT", editorPage.sections[sectionKey]);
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
  assert.deepEqual(publicFestivalSections((await pages().findOne({ key: festivalKey }))?.sections), publicPage.sections);

  const seoPath = "/seo/page/" + encodeURIComponent(festivalPath);
  const { data: defaultSeo } = await (await fetch(api + seoPath)).json();
  // The hero saved above is the default share image, not an OG image that somebody chose
  assert.equal(defaultSeo.open_graph, "");
  assert.equal(defaultSeo.page_image, image);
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

test("a saved festival date and film video reach the public page; a bad placeholder or link is refused", async () => {
  const film = { label: "First Prize", title: "Test film", credit: "A Director", imageAlt: "A still",
    image: "https://res.cloudinary.com/demo/image/upload/v1/namo-gange/content/thumb.webp", videoHref: "https://youtu.be/dQw4w9WgXcQ" };
  assert.equal((await updateFestivalSection("upcoming", { finaleDates: "4–6 September 2028" })).status, 200);
  assert.equal((await updateFestivalSection("winningFilms", { items: [film] })).status, 200);
  assert.equal((await updateFestivalSection("winningFilms", { items: [{ ...film, videoHref: "https://mokshasewa.org/" }] })).status, 400);
  assert.equal((await updateFestivalSection("about", { purpose: "See {finalDates}" })).status, 400);
  const { data: { sections } } = await (await fetch(api + festivalEndpoint)).json();
  assert.equal(sections.awards.label, "Arogya Film Festival · 2028");
  assert.deepEqual(sections.winningFilms.items, [film]);
});

test("the original form windows apply before staff save the page", async () => {
  await pages().deleteMany({ key: festivalKey });
  const headers = { Origin: origin, "Content-Type": "application/json", "X-Forwarded-For": "192.0.2.40" };
  const { formTicket } = await (await fetch(api + "/forms/contact/ticket", { headers })).json();
  const { data: { sections } } = await (await fetch(api + festivalEndpoint)).json();
  const { opensAt, closesAt } = sections.attendeeRegistration;
  const open = Date.now() >= Date.parse(opensAt) && Date.now() < Date.parse(closesAt);
  await setTimeout(3050);
  const response = await fetch(api + festivalSubmissions, { method: "POST", headers, body: JSON.stringify({ guard: { formTicket }, fields: {
    submissionType: "attendee", name: "Early Tester", email: "early@example.test", phone: "9123456793", city: "Delhi" } }) });
  assert.equal(response.status, open ? 201 : 403);
  await mongoose.connection.db!.collection("ngt_public_intake").deleteMany({ email: "early@example.test" });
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
  // The CMS sets the accepted length (3–5 minutes)
  for (const duration of [2.9, 5.1]) assert.equal((await send({ ...film, duration }, "192.0.2.24")).status, 400);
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


test("all CMS pages hide private drafts and SEO, with previews restricted to authorized editors", async () => {
  const path = "/site-pages/missions";
  const before = await pages().countDocuments();
  const { data: original } = await (await fetch(api + path)).json();
  assert.ok(Object.keys(original.sections).length > 0);
  assert.equal((await admin("/site-pages")).status, 200);
  assert.equal(await pages().countDocuments(), before);
  assert.equal(await pages().findOne({ key: "missions" }), null);
  assert.equal((await admin(path + "/publish", "PUT", { status: "Draft", visibility: "Private" })).status, 200);
  const hidden = await (await fetch(api + path)).json();
  assert.deepEqual(hidden.data.sections, {});
  assert.equal(hidden.data.updatedBy, undefined);
  assert.equal(hidden.data.definition, undefined);
  const forged = await (await fetch(api + path, { headers: { Authorization: "Bearer invalid" } })).json();
  assert.deepEqual(forged.data.sections, {});
  assert.equal((await fetch(api + "/seo/page/" + encodeURIComponent(original.path))).status, 404);
  assert.equal((await admin("/seo/page/" + encodeURIComponent(original.path))).status, 200);
  const { data: preview } = await (await admin(path)).json();
  assert.deepEqual(preview.sections, original.sections);
  assert.ok(preview.updatedBy);
  assert.equal((await admin(path + "/publish", "PUT", { status: "Published", visibility: "Public" })).status, 200);
  const published = await (await fetch(api + path)).json();
  assert.deepEqual(published.data.sections, original.sections);
  assert.equal(published.data.updatedBy, undefined);
});

test("About GET never seeds content, saves sanitized rich text and restricts unpublished previews", async () => {
  const about = mongoose.connection.db!.collection("aboutpages");
  const before = await about.countDocuments();
  const response = await fetch(api + "/about-page");
  assert.equal(response.status, 200);
  assert.equal(await about.countDocuments(), before);
  const content = '<strong>Safe message</strong><img src="javascript:alert(1)" onerror="bad()"><script>bad()</script>';
  const saved = await admin("/about-page/section/chairmansMessage", "PUT", { paragraphs: [content] });
  assert.equal(saved.status, 200, await saved.clone().text());
  const data = (await saved.json()).data;
  assert.deepEqual(data.chairmansMessage.paragraphs, ["<strong>Safe message</strong>"]);
  assert.equal(await about.countDocuments(), before + 1);
  assert.equal((await admin("/about-page/publish", "PUT", { status: "Draft", visibility: "Private" })).status, 200);
  const hidden = (await (await fetch(api + "/about-page")).json()).data;
  assert.equal(hidden.chairmansMessage, undefined);
  assert.equal(hidden.publish.status, "Draft");
  assert.equal((await fetch(api + "/seo/page/" + encodeURIComponent("/about"))).status, 404);
  const preview = (await (await admin("/about-page")).json()).data;
  assert.deepEqual(preview.chairmansMessage.paragraphs, ["<strong>Safe message</strong>"]);
  assert.equal((await admin("/about-page/publish", "PUT", { status: "Published", visibility: "Public" })).status, 200);
  const publicPage = (await (await fetch(api + "/about-page")).json()).data;
  assert.deepEqual(publicPage.chairmansMessage.paragraphs, ["<strong>Safe message</strong>"]);
  assert.equal(publicPage.updated_by, undefined);
  assert.equal((await admin("/about-page/section/whoWeAre", "PUT", { cta: { label: "Bad", href: "javascript:bad()" } })).status, 400);
  const invalidSeo = await admin("/seo/not-a-valid-id", "PUT", { metaTitle: "Anything" });
  assert.equal(invalidSeo.status, 400);
  assert.equal((await invalidSeo.json()).message, "Invalid SEO record ID");
  const invalidBody = await admin("/seo/create", "POST", { page_path: { invalid: true } });
  assert.equal(invalidBody.status, 400);
});

test("rich HTML preserves formatting and removes active markup, encoded schemes and unsafe attributes", async () => {
  const input = '<p style="text-align:center;background:url(x)"><strong>Safe</strong><a href="jav&#x61;script:bad()">Link</a>' +
    '<a href="https://example.test/path" target="_blank" onclick="bad()">Good</a><svg><script>bad()</script></svg>' +
    '<img src="data:image/svg+xml,bad" onerror="bad()"><iframe src="https://example.test/evil"></iframe>' +
    '<div id="clobber" onmouseover="bad()">Text</div>';
  const output = sanitizeRichHtml(input);
  assert.match(output, /<strong>Safe<\/strong>/);
  assert.match(output, /href="https:\/\/example.test\/path" target="_blank" rel="noopener noreferrer"/);
  assert.doesNotMatch(output, /javascript|onclick|onerror|onmouseover|<svg|<script|data:image|<iframe|background|id=/i);
  assert.equal(sanitizeRichHtml(output), output);
  assert.equal(sanitizeRichHtml('<table><tr><td colspan="2">Cell</td></tr></table>'), '<table><tbody><tr><td colspan="2">Cell</td></tr></tbody></table>');
  const blogs = mongoose.connection.db!.collection("blogs");
  const id = new ObjectId();
  await blogs.insertOne({ _id: id, title: "Security fixture", slug: "security-fixture", status: "Active", description: input });
  const publicBlog = (await (await fetch(api + "/blog")).json()).data.find((row: { _id: string }) => row._id === id.toHexString());
  assert.equal(publicBlog.description, output);
  assert.equal((await blogs.findOne({ _id: id }))?.description, input);
});

test("IP blocks count unsuccessful submissions and cannot be evaded by case or parallel requests", async () => {
  await ipLimitIndexes();
  const app = express();
  app.use(ipBlockGuard({ ...config, NODE_ENV: "production" }));
  app.post("/api/v1/contact-enquiry", (_req, res) => res.sendStatus(400));
  app.post("/api/v1/aviral-ganga/submissions", (_req, res) => res.sendStatus(400));
  const instance = await new Promise<ReturnType<typeof app.listen>>(resolve => {
    const running = app.listen(0, "127.0.0.1", () => resolve(running));
  });
  try {
    const address = instance.address();
    assert.ok(address && typeof address !== "string");
    const url = `http://127.0.0.1:${address.port}/api/v1`;
    for (let attempt = 0; attempt < 5; attempt++) assert.equal((await fetch(url + "/contact-enquiry", { method: "POST" })).status, 400);
    assert.equal((await fetch(url + "/CONTACT-ENQUIRY", { method: "POST" })).status, 429);
    const counts = mongoose.connection.db!.collection("ngt_ip_attempts");
    assert.equal(await counts.countDocuments({ api: "contact-enquiry" }), 6);
    const parallel = await Promise.all(Array.from({ length: 20 }, () => fetch(url + "/aviral-ganga/submissions", { method: "POST" })));
    assert.ok(parallel.filter(result => result.status === 400).length <= 15);
    assert.ok(parallel.some(result => result.status === 429));
    assert.equal(await counts.countDocuments({ api: "aviral-ganga" }), 20);
    assert.equal(await mongoose.connection.db!.collection("ngt_ip_blocks").countDocuments({ api: "aviral-ganga", isBlock: true }), 1);
  } finally {
    instance.close();
  }
});

test("CAPTCHA fails closed when an unconfigured production service receives a form", async () => {
  const production = { ...config, NODE_ENV: "production" as const, TURNSTILE_SECRET: undefined };
  const intake = createForms(production, createAuth(production));
  // A missing secret fails before inspecting the request or calling an external provider.
  await assert.rejects(intake.captcha({} as Parameters<typeof intake.captcha>[0], "contact"), { status: 503 });
});


test("generated emails and SEO use the configured deployment and preview origins", async () => {
  const staffEmail = buildStaffAgritechEmail({ formKey: "visitor", referenceNumber: "AGRI-TEST-1", contactName: "Test", email: "test@example.test" }, "https://admin.example.test");
  assert.match(staffEmail.html, /https:\/\/admin\.example\.test\/agritech-innovate-india-submissions\?ref=AGRI-TEST-1/);
  assert.doesNotMatch(staffEmail.html, /localhost|test@example\.test/);
  for (const [envType, expected] of [["live", config.WEBSITE_URL], ["local", config.WEBSITE_URL_LOCAL]] as const) {
    const response = await admin("/seo/generate", "POST", { page: "missions", envType });
    assert.equal(response.status, 200, await response.clone().text());
    const { data } = await response.json();
    assert.equal(data.canonicalUrl, expected + "/activities/missions");
    assert.equal(JSON.parse(data.schemaMarkup).publisher.url, config.WEBSITE_URL);
  }
});


async function limitedStaff(permissionIds: string[]) {
  const staffId = new ObjectId(), roleId = new ObjectId(), sid = new ObjectId(), now = new Date();
  const until = new Date(now.getTime() + 120_000);
  await roles().insertOne({ _id: roleId, name: "Restricted test staff", slug: roleId.toHexString(),
    permissionIds, status: "ACTIVE", createdAt: now, version: 0 });
  await staff().insertOne({
    _id: staffId, roleId, first_name: "Test", last_name: "Staff", username: staffId.toHexString(),
    email: staffId.toHexString() + "@example.test", mobile: "+919123456710", password: "unused",
    status: "Active", encryptedTotp: packSecret(newTotp(), config.DATA_ENCRYPTION_KEY, staffId.toHexString()), createdAt: now,
  });
  await sessions().insertOne({ _id: sid, staffId, credentialVersion: 0, createdAt: now, digest: randomBytes(32).toString("hex"),
    expiresAt: until, idleUntil: until, freshUntil: until });
  return jwt.sign({ sid: sid.toHexString() }, Buffer.from(tokenKey, "hex"), {
    subject: staffId.toHexString(), algorithm: "HS256", issuer: "ngt-staff", audience: "ngt-admin", expiresIn: 120,
  });
}

test("Agritech saves distinct concurrent references, validates statuses and preserves archived records", async () => {
  const route = "/agritech-enquiries";
  const records = mongoose.connection.db!.collection("agritechenquiries");
  const year = new Date().getUTCFullYear();
  const legacyId = new ObjectId();
  await records.insertOne({ _id: legacyId, referenceNumber: "AGRI-ENQ-" + year + "-9999", contactName: "Imported Record",
    status: "New", enquiryType: "General Enquiry", createdAt: new Date(), fields: {} });
  const tickets = await Promise.all(Array.from({ length: 6 }, async () => {
    const response = await fetch(api + "/forms/contact/ticket", { headers: { Origin: origin } });
    assert.equal(response.status, 200);
    return (await response.json()).formTicket as string;
  }));
  await setTimeout(3100);
  const fields = { full_name: "Asha Rao", email_address: "asha@example.test", mobile_number: "+91 9876543210",
    country: "India", subject: "General enquiry", enquiry_type: "General", message: "I would like to attend." };
  const submit = (index: number, body: FormData | object) => {
    const headers = new Headers({ Origin: origin, "X-Form-Ticket": tickets[index] });
    if (!(body instanceof FormData)) headers.set("Content-Type", "application/json");
    return fetch(api + route + "/create", { method: "POST", headers, body: body instanceof FormData ? body : JSON.stringify(body) });
  };
  const input = { formKey: "general", fields, consent: true };
  const invalid = await submit(0, { ...input, fields: { ...fields, country: "Unlisted country" } });
  assert.equal(invalid.status, 400);
  const successful = await Promise.all([0, 1, 2, 3].map(index => submit(index, input)));
  const refs = await Promise.all(successful.map(async response => {
    assert.equal(response.status, 201, await response.clone().text());
    return (await response.json()).data.referenceNumber as string;
  }));
  assert.equal(new Set(refs).size, 4);
  assert.ok(refs.every(ref => Number(ref.split("-").at(-1)) > 9999));
  const retry = await submit(0, input);
  assert.equal(retry.status, 200);
  assert.equal((await retry.json()).data.referenceNumber, refs[0]);

  const fileForm = agriForms.find(form => form.fields.some(field => field.type === "file"))!;
  const values = Object.fromEntries(fileForm.fields.filter(field => field.required && !["checkbox", "file"].includes(field.type)).map(field => [
    field.key, field.type === "email" ? "asha@example.test" : field.type === "tel" ? "+91 9876543210"
      : field.type === "select" ? field.options[0] : field.type === "url" ? "https://example.test"
        : field.type === "number" ? "2" : "Asha Rao",
  ]));
  const form = new FormData();
  form.append("payload", JSON.stringify({ formKey: fileForm.key, fields: values, consent: true }));
  const { default: sharp } = await import("sharp");
  const fixture = await sharp({ create: { width: 10, height: 10, channels: 3, background: "white" } }).png().toBuffer();
  form.append("attachment", new Blob([new Uint8Array(fixture)], { type: "image/png" }), "fixture.png");
  const uploaded = await submit(4, form);
  assert.equal(uploaded.status, 201, await uploaded.clone().text());
  const attachmentRecord = await records.findOne({ referenceNumber: (await uploaded.json()).data.referenceNumber });
  assert.ok(attachmentRecord?.attachment.encrypted);
  const attachment = route + "/" + attachmentRecord!._id + "/attachment";
  assert.equal((await fetch(api + attachment, { method: "POST" })).status, 401);
  const downloaded = await admin(attachment, "POST");
  assert.equal(downloaded.status, 200);
  assert.equal(downloaded.headers.get("content-type"), "image/webp");

  assert.equal((await fetch(api + route)).status, 401);
  const page = await admin(route + "?limit=2");
  const list = await page.json();
  assert.equal(list.data.length, 2);
  assert.equal(list.total, 6);
  assert.ok(list.data.every((row: Record<string, unknown>) => !("attachment" in row) && !("ticketHash" in row)));
  const path = route + "/" + legacyId;
  assert.equal((await admin(path, "PUT", { status: "Made up" })).status, 400);
  assert.equal((await admin(path, "PUT", { status: "Contacted" })).status, 200);
  assert.equal((await admin(path, "DELETE")).status, 404);
  assert.equal((await admin(path + "/archive", "POST")).status, 204);
  assert.ok((await records.findOne({ _id: legacyId }))?.deletedAt instanceof Date);
  assert.equal((await (await admin(route + "?archived=true")).json()).total, 1);
  assert.equal((await admin(path + "/restore", "POST")).status, 204);
  const viewer = await limitedStaff(["contact.read"]);
  const exportPath = route + "/export";
  assert.equal((await fetch(api + exportPath, { headers: { Authorization: "Bearer " + viewer } })).status, 403);
  await records.updateOne({ _id: legacyId }, { $set: { contactName: "=Legacy value" } });
  const csv = await admin(exportPath);
  assert.equal(csv.status, 200);
  assert.match(await csv.text(), /"'=Legacy value"/);
  const trail = await audits().find({ entityId: legacyId.toHexString() }).toArray();
  for (const action of ["AGRITECH_STATUS_UPDATED", "AGRITECH_ARCHIVED", "AGRITECH_RESTORED"]) {
    assert.ok(trail.some(row => row.action === action), action);
  }
});

test("Agritech returns a receipt before email and claims each pending delivery once", async (t) => {
  const smtp = { ...config, SMTP_HOST: "smtp.example.test", SMTP_FROM: "forms@example.test",
    AGRITECH_TEAM_EMAIL: "agritech@example.test" };
  const instance = await new Promise<typeof server>(resolve => {
    const running = createApp(smtp).listen(0, "127.0.0.1", () => resolve(running));
  });
  t.after(() => instance.close());
  const sent: string[] = [];
  const messages: Array<{ to: string; subject: string; text: string; html: string }> = [];
  const transport = nodemailer.createTransport({ streamTransport: true });
  t.mock.method(transport, "sendMail", async (message: typeof messages[number]) => {
    await setTimeout(70);
    sent.push(message.to);
    messages.push(message);
  });
  t.mock.method(nodemailer, "createTransport", () => transport);
  const base = "http://127.0.0.1:" + instance.address().port + "/api/v1";
  const ticketRequest = await fetch(base + "/forms/contact/ticket", { headers: { Origin: origin } });
  assert.equal(ticketRequest.status, 200);
  const { formTicket } = await ticketRequest.json();
  await setTimeout(3100);
  const response = await fetch(base + "/agritech-enquiries/create", {
    method: "POST", headers: { Origin: origin, "X-Form-Ticket": formTicket, "Content-Type": "application/json" },
    body: JSON.stringify({ formKey: "general", consent: true, fields: {
      full_name: "Asha Rao", email_address: "visitor@example.test", mobile_number: "+91 9876543210",
      country: "India", subject: "Delivery fixture", enquiry_type: "General", message: "Checking the acknowledgement.",
    } }),
  });
  assert.equal(response.status, 201, await response.clone().text());
  const { data } = await response.json();
  assert.ok(data.referenceNumber);
  assert.deepEqual(sent, []);
  const enquiries = mongoose.connection.db!.collection("agritechenquiries");
  const filter = { referenceNumber: data.referenceNumber };
  assert.equal((await enquiries.findOne(filter))?.emailDelivery.visitor.state, "pending");

  // The emails use the event details staff have saved when they are sent
  const { hero } = (await (await fetch(api + "/site-pages/agritechInnovateIndia")).json()).data.sections;
  const saveHero = async (section: object) => assert.equal((await admin("/site-pages/agritechInnovateIndia/section/hero", "PUT", section)).status, 200);
  await saveHero({ ...hero, dates: "9–10 March 2028", venue: "Expo Mart, Greater Noida", phone: "+91 91234 56789", email: "expo@example.test" });
  t.after(() => saveHero(hero));
  await Promise.all([processAgritechEmail(smtp), processAgritechEmail(smtp)]);
  const saved = await enquiries.findOne(filter);
  assert.equal(saved?.visitorEmailSent, true);
  assert.equal(saved?.staffEmailSent, true);
  assert.deepEqual(sent.sort(), ["agritech@example.test", "visitor@example.test"]);
  for (const { subject, text, html } of messages) {
    assert.match(subject, /2028/);
    for (const body of [text, html]) {
      assert.match(body, /9–10 March 2028, Expo Mart, Greater Noida/);
      assert.doesNotMatch(subject + body, /September 2027|Innovate India 2027|Pragati Maidan/);
    }
  }
  assert.match(messages.find(message => message.to === "visitor@example.test")!.text, /expo@example\.test \| \+91 91234 56789/);
});

test("Agritech emails keep the original event details until staff save others", () => {
  assert.deepEqual(agritechEvent({ dates: " ", venue: "", phone: null }), {
    title: "Agritech Innovate India 2027", year: "2027", dates: "21–23 September 2027", venue: "Pragati Maidan, New Delhi",
    phone: "+91 96549 00525", email: "info@namogange.org",
  });
  assert.equal(agritechEvent({ dates: "To be announced" }).title, "Agritech Innovate India");
  assert.equal(agritechEvent({ accent: "India 2028\r\nBcc: x" }).title, "Agritech Innovate India 2028 Bcc: x");
});

test("blog and FAQ changes survive reload and publish only public content", async () => {
  const viewer = await limitedStaff(["content.read"]);
  const denied = await fetch(api + "/blog/admin", {
    method: "POST", headers: { Authorization: "Bearer " + viewer, Origin: origin, "Content-Type": "application/json" },
    body: JSON.stringify({ title: "Fixture" }),
  });
  assert.equal(denied.status, 403);
  const created = await admin("/blog/admin", "POST", { title: "Editorial fixture", slug: "editorial-fixture",
    author: "Namo Gange Trust", content: "<p>Published after review.</p>", isPublished: false });
  assert.equal(created.status, 201, await created.clone().text());
  const post = await created.json();
  assert.equal((await (await admin("/blog/admin/" + post._id)).json()).title, "Editorial fixture");
  assert.ok(!(await (await fetch(api + "/blog")).json()).data.some((row: { slug: string }) => row.slug === post.slug));
  assert.equal((await admin("/blog/admin/" + post._id, "PUT", { isPublished: true })).status, 200);
  assert.ok((await (await fetch(api + "/blog")).json()).data.some((row: { slug: string }) => row.slug === post.slug));

  const faq = await admin("/faqs/admin", "POST", { question: "When does it open?", answer: "On Friday.",
    category: "General", isActive: true, visibility: "Internal" });
  assert.equal(faq.status, 201, await faq.clone().text());
  const saved = await faq.json();
  assert.equal((await (await admin("/faqs/admin/" + saved._id)).json()).answer, "On Friday.");
  assert.ok(!(await (await fetch(api + "/faq")).json()).data.some((row: { _id: string }) => row._id === saved._id));
  assert.equal((await admin("/faqs/admin/" + saved._id, "PUT", { visibility: "Public" })).status, 200);
  assert.ok((await (await fetch(api + "/faq")).json()).data.some((row: { _id: string }) => row._id === saved._id));
});

test("every media redirect goes through the same request policy", async () => {
  const requested: string[] = [];
  const response = await fetchMediaLink("https://publisher.example.test/start", 1000, async (url) => {
    requested.push(url);
    if (requested.length === 1) return new Response(null, { status: 302, headers: { location: "/final" } });
    return new Response(null, { status: 200 });
  });
  assert.equal(response.status, 200);
  assert.deepEqual(requested, ["https://publisher.example.test/start", "https://publisher.example.test/final"]);
  await assert.rejects(fetchMediaLink("https://publisher.example.test/start", 1000, async (url) => {
    if (url.endsWith("/start")) return new Response(null, { status: 301, headers: { location: "https://second.example.test/review" } });
    throw new Error("Rejected by destination policy");
  }), /Rejected by destination policy/);
});


test("event delivery queues honor consent, channel settings and environment across events", () => {
  const init = [initialBoeDelivery, initialIhexDelivery, initialPhweDelivery, initialMbmaDelivery, initialNgtFarmsDelivery, initialAgDelivery, initialBdweDelivery];
  const enabled = { ...config, NODE_ENV: "production" as const, SMTP_HOST: "smtp.example.test",
    SMTP_FROM: "forms@example.test", OPUS_API_KEY: "fixture", BOE_NOTIFICATIONS_ENABLED: true,
    IHEX_NOTIFICATIONS_ENABLED: true, PHWE_NOTIFICATIONS_ENABLED: true, MBMA_NOTIFICATIONS_ENABLED: true,
    NGTF_NOTIFICATIONS_ENABLED: true, AG_NOTIFICATIONS_ENABLED: true, BDWE_NOTIFICATIONS_ENABLED: true };
  const settings = { visitorEmail: true, visitorWhatsApp: true, teamEmail: false, teamWhatsApp: false };
  const now = new Date("2027-01-15T00:00:00.000Z");
  const submission = { formKey: "volunteer", email: "visitor@example.test", mobile: "+919876543210",
    data: { consent: true, whatsappOptIn: false } };
  const job = { state: "pending", attempts: 0, nextAt: now };
  for (const schedule of init) {
    assert.deepEqual(schedule(enabled, settings, submission, now), { visitorEmail: job }, schedule.name);
    assert.deepEqual(schedule(enabled, settings, { ...submission, data: { ...submission.data, whatsappOptIn: true } }, now),
      { visitorEmail: job, visitorWhatsApp: job }, schedule.name);
    assert.deepEqual(schedule(enabled, settings, { ...submission, email: "" }, now), {}, schedule.name);
    assert.deepEqual(schedule(enabled, { ...settings, visitorEmail: false }, submission, now), {}, schedule.name);
    assert.deepEqual(schedule({ ...enabled, NODE_ENV: "test" }, settings, submission, now), {}, schedule.name);
  }
});

test("Arogya Mantra CMS accepts every default section and publishes edits", async () => {
  const path = "/site-pages/arogyaMantra";
  const { data } = await (await admin(path)).json();
  assert.equal(data.path, "/activities/missions/arogya-mantra");
  assert.equal(data.definition.sections.length, 16);
  data.sections.hero.titleLead = "Updated mission";
  for (const section of data.definition.sections) {
    const response = await admin(path + "/section/" + section.key, "PUT", data.sections[section.key]);
    assert.equal(response.status, 200, section.key + " " + await response.text());
  }
  const saved = await (await fetch(api + path)).json();
  assert.equal(saved.data.sections.hero.titleLead, "Updated mission");
});

test("Arogya Mantra stores separate opt-in and deduplicates contact submissions", async (t) => {
  const sent: string[] = [];
  const transport = nodemailer.createTransport({ streamTransport: true });
  t.mock.method(transport, "sendMail", async (message: { text: string }) => { sent.push(message.text); });
  t.mock.method(nodemailer, "createTransport", () => transport);
  const provider = { ...config, SMTP_HOST: "am.example.test", SMTP_FROM: "forms@example.test",
    FORM_NOTIFY_EMAIL: "staff@example.test", OPUS_API_KEY: "test", PUBLIC_OTP_WHATSAPP_URL: "https://am.example.test/send" };
  const instance = await new Promise<typeof server>(resolve => {
    const running = createApp(provider).listen(0, "127.0.0.1", () => resolve(running));
  });
  t.after(() => instance.close());
  const base = "http://127.0.0.1:" + instance.address().port + "/api/v1";
  const campaigns = ["reg", "enq"].map(code => ({
    _id: "wa.am." + code + ".visitor", channel: "whatsapp", enabled: true, deletedAt: null,
    approvalStatus: "approved",
  }));
  await mongoose.connection.db!.collection<{ _id: string }>("ngt_message_templates").insertMany(campaigns);
  const whatsapp: string[] = [];
  const original = globalThis.fetch;
  t.mock.method(globalThis, "fetch", async (url: string | URL, init?: RequestInit) => {
    if (!String(url).startsWith(provider.PUBLIC_OTP_WHATSAPP_URL)) return original(url, init);
    whatsapp.push(new URL(url).searchParams.get("msg") ?? "");
    return Response.json({ status: "success" });
  });
  const headers = { Origin: origin, "Content-Type": "application/json", "X-Forwarded-For": "192.0.2.151" };
  const { formTicket } = await (await fetch(base + "/forms/contact/ticket", { headers })).json();
  await setTimeout(3050);
  const send = (fields: unknown) => fetch(base + "/contact-enquiry", {
    method: "POST", headers, body: JSON.stringify({ guard: { formTicket }, fields }),
  });
  const common = { name: "Test Visitor", phone: "9123456789", email: "am.test+fixture@office.example.test", city: "Delhi", consent: true };
  const reg = { ...common, enquiryType: "Arogya Mantra \u2014 Programme Registration", interest: "AYUSH awareness", mode: "Online", message: "" };
  const enq = { ...common, enquiryType: "Arogya Mantra \u2014 Enquiry", subject: "Topic suggestion", message: "Educational topics", whatsappConsent: true };
  assert.equal((await send({ ...reg, consent: false })).status, 400);
  assert.equal((await send({ ...reg, mode: "invalid" })).status, 400);
  assert.equal((await send({ ...enq, message: "a".repeat(1001) })).status, 400);
  for (const invalid of [{ phone: "912345678" }, { phone: "91234567890" }, { phone: "+919123456789" },
    { phone: "5123456789" }, { email: "am@example" }, { email: "am..test@example.test" }]) {
    assert.equal((await send({ ...reg, ...invalid })).status, 400);
  }
  assert.equal((await send({ ...enq, email: "am.example.test" })).status, 400);
  assert.equal((await send({ ...enq, phone: "912345678901" })).status, 400);
  const refs: string[] = [];
  for (const fields of [reg, enq]) {
    const result = await send(fields);
    assert.equal(result.status, 201, await result.clone().text());
    const { data } = await result.json();
    assert.ok(data.referenceNumber.startsWith(fields === reg ? "NGT-AM-REG-" : "NGT-AM-ENQ-"));
    const retry = await send(fields);
    assert.equal((await retry.json()).data.referenceNumber, data.referenceNumber);
    const saved = await mongoose.connection.db!.collection("ngt_public_intake").findOne({ reference: data.referenceNumber });
    refs.push(data.referenceNumber);
    assert.ok(saved?.consentAt);
    assert.equal(saved.data.whatsappConsent, fields === enq);
  }
  for (let i = 0; i < 50 && (sent.length < 4 || !whatsapp.length); i++) await setTimeout(20);
  assert.equal(sent.length, 4);
  for (const ref of refs) assert.equal(sent.filter(text => text.includes(ref)).length, 2);
  assert.equal(whatsapp.length, 1);
  assert.ok(whatsapp[0].includes(refs[1]) && whatsapp[0].includes(enq.subject));
  assert.ok(!whatsapp[0].includes("{{"));
});

test("website text uses authorised section writes, respects visibility, and stays out of the page list", async () => {
  const route = "/site-pages/uihome";
  const read = async () => (await (await fetch(api + route)).json()).data.sections;
  assert.equal((await read()).HomeSlider.labelPlayText, "Play");
  assert.equal(await pages().countDocuments({ key: "uihome" }), 0);
  const edit = (data: unknown) => admin(route + "/section/HomeSlider", "PUT", data);
  assert.equal((await edit({ arbitrary: "no" })).status, 400);
  assert.equal((await edit({ labelPlayText: { value: "no" } })).status, 400);
  assert.equal((await edit({ labelPlayText: "Resume" })).status, 200);
  assert.equal((await read()).HomeSlider.labelPlayText, "Resume");
  assert.equal((await edit({ isActive: false })).status, 200);
  assert.deepEqual((await read()).HomeSlider, { isActive: false });
  assert.equal((await (await admin(route)).json()).data.sections.HomeSlider.labelPlayText, "Resume");
  const items = [{ heading: "News", body: "Staff update" }];
  assert.equal((await admin(route + "/section/additional", "PUT", { items })).status, 200);
  assert.deepEqual((await read()).additional.items, items);
  assert.equal((await admin(route + "/section/additional", "PUT", { items: Array(11).fill(items[0]) })).status, 400);
  const list = (await (await admin("/site-pages")).json()).data;
  assert.equal(list.some((page: { key: string }) => page.key === "uihome"), false);
  await pages().updateOne({ key: "home" }, { $set: { "publish.visibility": "Private" } }, { upsert: true });
  assert.deepEqual(await read(), {});
  await pages().updateOne({ key: "home" }, { $unset: { "publish.visibility": "" } });
});

test("IHWE sector cards round trip with visibility and keep their designed slots", async () => {
  const route = "/site-pages/healthWellnessExpo";
  const original = (await (await admin(route)).json()).data;
  assert.equal(original.definition.sections.length, 18);
  const sectors = original.sections.sectors;
  assert.ok(sectors.items.length > 1);
  sectors.items[0].pointOne = "Staff updated sector detail";
  const save = (value: unknown) => admin(route + "/section/sectors", "PUT", value);
  assert.equal((await save(sectors)).status, 200);
  const updated = (await (await fetch(api + route)).json()).data;
  assert.equal(updated.sections.sectors.items[0].pointOne, "Staff updated sector detail");
  assert.equal((await save({ ...sectors, items: [] })).status, 400);
  assert.equal((await save({ ...sectors, isActive: false })).status, 200);
  assert.equal((await (await fetch(api + route)).json()).data.sections.sectors.isActive, false);
});

test("IHWE editor persists the schedule, enquiry cards and images and rejects invalid calendar ranges", async () => {
  const route = "/site-pages/healthWellnessExpo";
  const page = (await (await admin(route)).json()).data;
  const save = (key: string, patch: Record<string, unknown>) =>
    admin(route + "/section/" + key, "PUT", { ...page.sections[key], ...patch });
  for (const dates of ["31 February 2028", "2–1 May 2028", "2028-01-01 to 2028-03-01"]) {
    assert.equal((await save("upcomingEvent", { dates })).status, 400);
  }
  assert.equal((await save("upcomingEvent", { dates: "2–4 May 2028", venue: "Test Pavilion" })).status, 200);
  const items = page.sections.enquiries.items;
  assert.equal(items.length, 4);
  items[0].cta = "New visitor button";
  assert.equal((await save("enquiries", { items })).status, 200);
  const desktopImage = page.sections.hero.mobileImage;
  assert.equal((await save("hero", { desktopImage })).status, 200);
  const { sections } = (await (await fetch(api + route)).json()).data;
  assert.equal(sections.upcomingEvent.dates, "2–4 May 2028");
  assert.equal(sections.enquiries.items[0].cta, "New visitor button");
  assert.equal(sections.hero.desktopImage, desktopImage);
});

test("mission, membership, media, account and campus controls appear in CMS and persist", async () => {
  const edits = [
    ["acharyajiOnline", "pricing", "navLabel"],
    ["yogshalaJobs", "candidates", "audienceLabel"],
    ["yogshalaJobs", "opportunities", "navLabel"],
    ["membership", "registrationForm", "monetarySupportOptions"],
    ["volunteer", "registrationForm", "nextStep3Label"],
    ["contactUs", "enquirySection", "confirmMessage"],
    ["studentCampus", "enquiryForm", "chapterConfirmTitle"],
    ["media", "hero", "socialMediaNavLabel"],
    ["home", "chairmanMessage", "modalParagraph3"],
    ["home", "latestNewsMedia", "newspaperHeading"],
    ["websiteAccount", "profileNotice", "saveLabel"],
  ] as const;
  for (const [key, section, field] of edits) {
    const route = "/site-pages/" + key;
    const { data } = await (await admin(route)).json();
    const meta = data.definition.sections.find((entry: { key: string }) => entry.key === section);
    assert.equal(meta.fields.filter((item: { key: string }) => item.key === field).length, 1, field);
    const value = "Edited " + field;
    assert.equal((await admin(route + "/section/" + section, "PUT", { ...data.sections[section], [field]: value })).status, 200, field);
    const result = await (await fetch(api + route)).json();
    assert.equal(result.data.sections[section][field], value, field);
  }
});
