import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import { after, before, test, type TestContext } from "node:test";
import { setTimeout } from "node:timers/promises";
import { ObjectId } from "mongodb";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import nodemailer from "nodemailer";
import sharp from "sharp";
// @ts-expect-error The entry point is JavaScript.
import { createApp } from "../server.js";
import agritechForms from "../src/secure/agritechForms.json" with { type: "json" };
import ajoForms from "../src/secure/ajoForms.json" with { type: "json" };
import annSewaForms from "../src/secure/annSewaForms.json" with { type: "json" };
import aviralGangaForms from "../src/secure/aviralGangaForms.json" with { type: "json" };
import boeForms from "../src/secure/boeForms.json" with { type: "json" };
import icaForms from "../src/secure/icaForms.json" with { type: "json" };
import icoaForms from "../src/secure/icoaForms.json" with { type: "json" };
import ihexForms from "../src/secure/ihexForms.json" with { type: "json" };
import mbmaForms from "../src/secure/mbmaForms.json" with { type: "json" };
import ngtFarmsForms from "../src/secure/ngtFarmsForms.json" with { type: "json" };
import phweForms from "../src/secure/phweForms.json" with { type: "json" };
import ssbsForms from "../src/secure/ssbsForms.json" with { type: "json" };
import yjForms from "../src/secure/yjForms.json" with { type: "json" };
import yscForms from "../src/secure/yogshalaClinicForms.json" with { type: "json" };
import { startAgritechNotifications } from "../src/secure/agritech.ts";
import { buildAnnSewaMessage, startAnnSewaNotifications } from "../src/secure/annSewaNotifications.ts";
import { buildAgMessage, startAviralGangaNotifications } from "../src/secure/aviralGangaNotifications.ts";
import { bdweDefinitions } from "../src/secure/bdweIntake.ts";
import { buildBdweMessage, startBdweNotifications } from "../src/secure/bdweNotifications.ts";
import { startBlogNotifications } from "../src/secure/blogNotifications.ts";
import { buildBoeMessage, startBoeNotifications } from "../src/secure/boeNotifications.ts";
import { startClinicNotifications } from "../src/secure/clinicNotifications.ts";
import { randomToken, sha256 } from "../src/secure/crypto.ts";
import { deliveryJobIndex } from "../src/secure/deliveryIndex.ts";
import { donationIndexes, hmac } from "../src/secure/donations.ts";
import { type Config, loadConfig } from "../src/secure/env.ts";
import { formIndexes } from "../src/secure/forms.ts";
import { buildIcaMessage, startIcaNotifications } from "../src/secure/icaNotifications.ts";
import { buildIhexMessage, startIhexNotifications } from "../src/secure/ihexNotifications.ts";
import { buildMbmaMessage, startMbmaNotifications } from "../src/secure/mbmaNotifications.ts";
import { buildNgtFarmsMessage, startNgtFarmsNotifications } from "../src/secure/ngtFarmsNotifications.ts";
import { buildPhweMessage, startPhweNotifications } from "../src/secure/phweNotifications.ts";
import { RUNTIME_SETTINGS } from "../src/secure/runtimeSettings.ts";
import { buildSsbsMessage, startSsbsNotifications } from "../src/secure/ssbsNotifications.ts";
import { counters, database, secureIndexes } from "../src/secure/store.ts";
import { type TeamInboxKey, teamPhoneKey } from "../src/secure/teamInbox.ts";

/*
 * Every public form, end to end: posted to the real endpoint, delivered by the real workers. The person gets one email
 * and the form's own team mailbox gets one; an empty box uses the default inbox and never another team's. WhatsApp works
 * the same way: one message to the person and one to the form's own team number, or to the default team numbers.
 */
const origin = "http://localhost:3002", gateway = "https://team-inbox-gateway.example.invalid";
const secret = () => randomBytes(32).toString("hex");
const boxKeys = RUNTIME_SETTINGS.filter(entry => entry.group === "teamEmail" && entry.key !== "FORM_NOTIFY_EMAIL").map(entry => entry.key as TeamInboxKey);
const boxOf = (key: string) => key.toLowerCase().replaceAll("_", "-") + "@team.example.test";
const defaultBox = "default@team.example.test";
const numberOf = (key: TeamInboxKey) => "9170000000" + String(boxKeys.indexOf(key) + 10);
// The second mobile is listed twice, with and without the country code: it still gets one alert
const defaultNumbers = ["918111111111", "918222222222"];
const environment = {
  // The workers do nothing in test mode
  NODE_ENV: "development", WEBSITE_URL: "https://site.example.test", HOST: "127.0.0.1", PORT: "8000", LOG_LEVEL: "error",
  MONGO_URL: "mongodb://localhost/unused", CORS_ORIGINS: origin + ",http://localhost:3003", ADMIN_ORIGIN: "http://localhost:3003",
  COOKIE_NAME: "ngt-inbox-test", COOKIE_SECURE: "false", COOKIE_SAME_SITE: "strict", ACCESS_TOKEN_KEY: secret(), DATA_ENCRYPTION_KEY: secret(),
  SMTP_HOST: "smtp.example.test", SMTP_FROM: "forms@example.test", FORM_NOTIFY_EMAIL: defaultBox,
  OPUS_API_KEY: secret(), PUBLIC_OTP_WHATSAPP_URL: "https://whatsapp.example.invalid/send", ADMIN_WHATSAPP_NUMBERS: "8111111111,8222222222,+918222222222",
  RAZORPAY_API_ORIGIN: gateway, RAZORPAY_KEY_ID: "rzp_test_fixture", RAZORPAY_KEY_SECRET: secret(), RAZORPAY_WEBHOOK_SECRET: secret(),
};
const config: Config = loadConfig({ ...environment, ...Object.fromEntries(boxKeys.flatMap(key => [[key, boxOf(key)], [teamPhoneKey(key), "+" + numberOf(key)]])) });

let memory: MongoMemoryServer;
let server: ReturnType<ReturnType<typeof createApp>["listen"]>;
let app: ReturnType<typeof createApp>;
let base = "";
let orders = 0;
const realFetch = globalThis.fetch;
const sent: { to: string; subject: string }[] = [];
const whatsapps: { to: string; text: string }[] = [];
const stops: (() => void)[] = [];

before(async () => {
  memory = await MongoMemoryServer.create({ binary: { version: process.env.MONGOMS_VERSION || "8.0.10" } });
  await mongoose.connect(memory.getUri("ngt_team_inbox_test"));
  await Promise.all([secureIndexes(), formIndexes(), donationIndexes()]);
  await deliveryJobIndex();
  // The film festival's attendee form follows its own dates: keep it open whatever day the test runs
  await database().collection("ngt_site_pages").insertOne({ key: "arogyaFilmFestival", sections: { attendeeRegistration: { opensAt: "", closesAt: "" } } });
  globalThis.fetch = async (input, options) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    if (url.hostname === "127.0.0.1") return realFetch(input, options);
    if (url.hostname === "whatsapp.example.invalid") {
      whatsapps.push({ to: url.searchParams.get("mobile") ?? "", text: url.searchParams.get("msg") ?? "" });
      return Response.json({ status: "success" });
    }
    assert.equal(url.origin, gateway, "no other provider is called");
    if (url.pathname === "/v1/orders") {
      const body = JSON.parse(String(options?.body));
      return Response.json({ id: "order_inbox" + ++orders, amount: body.amount, currency: body.currency });
    }
    const payment = { id: "pay_inbox" + orders, order_id: "order_inbox" + orders, status: "captured", amount: 50000, currency: "INR", created_at: Math.round(Date.now() / 1000) };
    return Response.json(url.pathname.startsWith("/v1/orders/") ? { items: [payment] } : payment);
  };
  app = createApp(config);
  server = await new Promise(resolve => { const running = app.listen(0, "127.0.0.1", () => resolve(running)); });
  base = "http://127.0.0.1:" + (server.address() as AddressInfo).port + "/api/v1";
});

after(async () => {
  for (const stop of stops) stop();
  globalThis.fetch = realFetch;
  server?.close();
  await mongoose.disconnect();
  await memory?.stop();
});

const ticket = (kind = "contact") => {
  const timestamp = Date.now() - 3100, nonce = randomToken();
  return timestamp + "." + nonce + "." + hmac(config.ACCESS_TOKEN_KEY, "form:" + kind + ":" + origin + ":" + timestamp + ":" + nonce);
};
const json = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(base + path, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });
const guarded = (path: string, fields: unknown, kind = "contact") => json(path, { guard: { formTicket: ticket(kind), website: "" }, fields });
const mission = (path: string, fields: Record<string, unknown>) => guarded(path, { idempotencyKey: randomUUID(), ...fields });
function multipart(path: string, fields: unknown, kind = "contact", file?: [string, Buffer, string]) {
  const body = new FormData();
  body.set("fields", JSON.stringify(fields));
  if (file) body.set(file[0], new Blob([new Uint8Array(file[1])], { type: "image/png" }), file[2]);
  return fetch(base + path, { method: "POST", headers: { Origin: origin, "X-Form-Ticket": ticket(kind), "X-Form-Honeypot": "" }, body });
}

type Field = { key: string; required?: boolean; options?: string[]; kind?: string; type?: string; control?: string };
const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const person = "Asha Verma";
// BOE keeps one registration per mobile and date
let mobiles = 0;
const newPhone = () => "98" + String(10_000_000 + ++mobiles);
let phone = newPhone();
/** Only the required answers of a mission form (and the email, when it is optional), from the form's own field list */
const answers = (fields: Field[], email: string): Record<string, string> => Object.fromEntries(
  fields.filter(field => (field.required || /email/.test(field.key)) && field.type !== "checkbox").map(({ key, options, kind, type, control }) => {
    const input = kind ?? type ?? control ?? "";
    return [key, options?.length ? options[0] : input === "email" ? email : input === "tel" ? "+91" + phone : input === "date" ? today
      : ["number", "int", "integer", "decimal"].includes(input) ? "5" : /name|contact_person/.test(key) ? person : "Example answer"];
  }));

const contact = (enquiryType: string, email: string, extra: Record<string, unknown> = {}) =>
  guarded("/contact-enquiry", { name: person, email, phone, enquiryType, message: "Please share the details.", consent: true, ...extra });

async function supportForm(email: string) {
  const mobile = phone, proofs = [randomToken(), randomToken()], now = new Date();
  await database().collection<{ _id: string }>("ngt_public_otp").insertMany([email, "+91" + mobile].map((destination, index) => ({
    _id: "fixture:" + destination, destination, codeHash: "unused", attempts: 0, sentAt: now, verifiedAt: now, expiresAt: new Date(now.getTime() + 600_000), proofDigest: sha256(proofs[index]),
  })));
  return guarded("/support/create", {
    name: person, email, mobile, gender: "Female", dob: "2000-01-01", supportType: "Individual", fullAddress: "Example address", city: "Delhi", state: "Delhi",
    prefferedContribution: "Time", message: "I can help on weekends", emailProof: proofs[0], mobileProof: proofs[1], consent: true,
  }, "support");
}

async function careerForm(email: string) {
  const candidateId = new ObjectId(), jobId = new ObjectId(), key = randomBytes(24).toString("base64url"), now = new Date();
  const applicationId = "NGT2026-9" + String(orders).padStart(2, "0") + String(Date.now()).slice(-3);
  await database().collection("ngt_career_jobs").insertOne({ _id: jobId, slug: "role-" + jobId.toHexString(), title: "Synthetic Role", status: "OPEN", deletedAt: null, createdAt: now, eligibilityThreshold: 40 });
  await database().collection("ngt_career_candidates").insertOne({ _id: candidateId, editKeyHash: sha256(key), name: person, email, verifiedPhone: "+91" + phone,
    cv: { fileId: new ObjectId(), originalFileName: "cv.pdf", fileType: "pdf", fileSize: 10, rawText: "Synthetic CV text ".repeat(10) }, createdAt: now, updatedAt: now, deletedAt: null });
  await database().collection("ngt_career_analyses").insertOne({ _id: new ObjectId(), candidateId, jobId, provider: "OpenAI", status: "COMPLETED", matchScore: 70,
    eligibilityThreshold: 40, eligible: true, matchedRequirements: [], missingRequirements: [], strengths: [], gaps: [], explanation: "", createdAt: now, updatedAt: now });
  await database().collection("ngt_career_applications").insertOne({ _id: new ObjectId(), applicationId, candidateId, jobId, status: "APPLICATION_IN_PROGRESS",
    hrStatus: "Not Forwarded", whyInterested: "", version: 0, deletedAt: null, createdAt: now, updatedAt: now });
  return json("/careers/applications/" + applicationId + "/submit", {}, { Cookie: "ngt_career_" + candidateId.toHexString() + "=" + key });
}

async function donation(email: string) {
  const order = await json("/donations/orders", { missionSlug: "aviral-ganga", activityId: "1-1", name: person, email, mobile: phone, amount: 500, frequency: "one-time",
    confirmed: true, privacyConsent: true, whatsappOptIn: true, requestKey: randomBytes(32).toString("base64url") });
  if (order.status !== 201) return order;
  const event = { event: "payment.captured", payload: { payment: { entity: { id: "pay_inbox" + orders, order_id: "order_inbox" + orders } } } };
  const response = await json("/payments/webhooks/razorpay", event, {
    "X-Razorpay-Signature": hmac(config.RAZORPAY_WEBHOOK_SECRET!, JSON.stringify(event)), "X-Razorpay-Event-Id": randomUUID() });
  // The webhook answers first and records the payment afterwards; the receipt worker then picks it up
  const recorded = () => database().collection<{ _id: string }>("ngt_donation_payments").findOne({ _id: "pay_inbox" + orders });
  for (let tries = 0; tries < 40 && !await recorded(); tries++) await setTimeout(100);
  stops.push(app.locals.startDonationReceiptWorker());
  return response;
}

const profile = await sharp({ create: { width: 8, height: 8, channels: 3, background: "red" } }).png().toBuffer();
const agritech = agritechForms.find(form => form.key === "general")!;
const forms: [name: string, box: TeamInboxKey, send: (email: string) => Promise<Response>][] = [
  ["Contact", "CONTACT_TEAM_EMAIL", email => contact("General Enquiry", email)],
  ["CSR", "CSR_TEAM_EMAIL", email => guarded("/csr-partnerships/create", { purpose: "Discuss a partnership", project: "Ann Sewa", organisationName: "Example Foundation",
    organisationType: "Company or foundation", contactName: person, workEmail: email, consent: true }, "csr")],
  ["Support", "SUPPORT_TEAM_EMAIL", supportForm],
  ["Volunteer", "VOLUNTEER_TEAM_EMAIL", email => guarded("/volunteers/create", { firstName: "Asha", lastName: "Verma", email, mobile: phone, isAdult: true, stateUt: "Delhi",
    district: "Central Delhi", city: "Delhi", locality: "Example Road", pinCode: "110001", sewaInterests: ["Tree Plantation"], availability: ["Weekends"],
    consentAccurate: true, consentCode: true, consentData: true }, "volunteer")],
  ["Membership", "MEMBER_TEAM_EMAIL", email => multipart("/members/create", { firstName: "Asha", lastName: "Verma", email, mobile: phone, address: "Example housing",
    pinCode: "110001", membership: "1year", consent: true }, "member", ["profileImage", profile, "profile.png"])],
  ["Campus", "CAMPUS_TEAM_EMAIL", email => guarded("/campus-engagement/create", { formType: "student", fullName: person, city: "Delhi", email, programme: "Yoga & Wellness", consent: true }, "campus")],
  ["Careers", "CAREER_TEAM_EMAIL", careerForm],
  ["Donation", "DONATION_TEAM_EMAIL", donation],
  ["Healthcare Awards", "AWARDS_TEAM_EMAIL", email => contact("Award Nomination Enquiry", email, { name: "Dr. A.P. O'Brien McDonald" })],
  ["Rangshala", "BKR_STAFF_EMAIL", email => contact("Bachchon Ki Rangshala — Volunteer", email, { message: "Please share the details.\nWhatsApp updates: Yes" })],
  ["Arogya Mantra registration", "AM_REG_STAFF_EMAIL", email => contact("Arogya Mantra — Programme Registration", email, { city: "Delhi", interest: "AYUSH awareness", mode: "Online", message: "", whatsappConsent: true })],
  ["Arogya Mantra enquiry", "AM_ENQ_STAFF_EMAIL", email => contact("Arogya Mantra — Enquiry", email, { city: "Delhi", subject: "Topic suggestion", whatsappConsent: true })],
  ["Ayush Mitra request", "AYUSH_TEAM_EMAIL", email => guarded("/ayush-mitra/requests", { service: "General enquiry", fullName: person, mobile: phone, email, area: "Ghaziabad", whatsappOptIn: true, consentShare: true }, "ayush")],
  ["Ayush Mitra provider", "AYUSH_TEAM_EMAIL", email => guarded("/ayush-mitra/providers", { fullName: person, mobile: phone, email, area: "Noida", services: "Yoga",
    qualifications: "Certified instructor", whatsappOptIn: true, consent: true }, "ayushProvider")],
  ["TGMY enquiry", "TGMY_TEAM_EMAIL", email => guarded("/tgmy/enquiries", { role: "Partner", fullName: person, mobile: phone, cityState: "Jaipur", email, message: "We want to help.", consent: true }, "tgmyEnquiry")],
  ["TGMY updates", "TGMY_TEAM_EMAIL", email => guarded("/tgmy/updates", { fullName: person, email, track: "adult", consent: true }, "tgmyUpdate")],
  ["Katha updates", "KATHA_TEAM_EMAIL", email => guarded("/bhagwat-katha/updates", { fullName: person, city: "Noida", channel: "Email", contact: email, consent: true }, "kathaUpdate")],
  ["Katha sewa", "KATHA_TEAM_EMAIL", email => guarded("/bhagwat-katha/sewa", { fullName: person, mobile: phone, city: "Delhi", support: "Yajman Support", email, consent: true }, "kathaSewa")],
  ["Film festival", "AFF_TEAM_EMAIL", email => guarded("/arogya-film-festival/submissions", { submissionType: "attendee", name: person, email, phone, city: "Noida", whatsappOptIn: true })],
  ["IHWE 2027", "IHWE_TEAM_EMAIL", email => multipart("/ihwe/2027/submissions", { formId: "stall", name: person, email, mobile: phone, organisation: "Herbal Labs",
    sector: "AYUSH & Traditional Medicine", country: "India", stallArea: "10–18 sq m", stallType: "Shell scheme", contactConsent: true })],
  ["Agritech", "AGRITECH_TEAM_EMAIL", email => json("/agritech-enquiries/create", { formKey: agritech.key, consent: true, whatsappOptIn: true, fields: { full_name: person, email_address: email,
    mobile_number: phone, country: "India", subject: "General enquiry", enquiry_type: "General", message: "I would like to attend." } }, { "X-Form-Ticket": ticket() })],
  ["Bharat Organic Expo", "BOE_STAFF_EMAIL", email => mission("/boe/2027/registrations", { screen: "28", fields: { full_name: person, mobile_number: phone, whatsappOptIn: true, email_address: email,
    country: "India", city: "Delhi", visitor_category: "Buyer", purpose_of_visit: "Sourcing", visit_date: "19 August 2027", consent: true } })],
  ["Indo Himalayan Expo", "IHEX_STAFF_EMAIL", email => mission("/ihex/2027/submissions", { screen: "20", fields: { ...answers(ihexForms["20"].fields, email), whatsappOptIn: true, consent: true } })],
  ["Punjab Expo", "PHWE_STAFF_EMAIL", email => mission("/phwe/2018/submissions", { screen: "20", fields: { ...answers(phweForms["20"].fields, email), whatsappOptIn: true, consent: true } })],
  ["Bharat Development Expo", "BDWE_STAFF_EMAIL", email => multipart("/bdwe/submissions", { form: "visitor", idempotencyKey: randomUUID(), fields: { full_name: person, email_address: email,
    mobile_number: phone, country: "India", city: "Delhi", state_ut: "Delhi", purpose_of_interest: "Welfare awareness", whatsappOptIn: true, consent: true } })],
  ["Meri Beti Mera Abhiman", "MBMA_STAFF_EMAIL", email => mission("/meri-beti-mera-abhiman/submissions", { form: "enquiry", fields: { name: person, mobile: phone, email, city: "Delhi",
    topic: "Campaign information", message: "When is the next programme?", whatsappOptIn: true, consent: true } })],
  ["NGT Farms", "NGTF_STAFF_EMAIL", email => mission("/ngt-farms/submissions", { form: "donation", fields: { name: person, mobile: phone, email, location: "Delhi",
    support_interest: "Farmer training", indicative_amount_inr: "5000", message: "Happy to help.", whatsappOptIn: true, consent: true } })],
  ["Swachh Bharat", "SSBS_STAFF_EMAIL", email => mission("/swachh-swasth-bharat/submissions", { form: "volunteer", fields: { name: person, phone, email, city: "Ghaziabad",
    interest: "Pond cleaning", availability: "Weekends", note: "I can help on Sundays.", whatsappOptIn: true, consent: true } })],
  ["Ann Sewa", "ANN_SEWA_STAFF_EMAIL", email => mission("/ann-sewa/submissions", { form: "donate", fields: { name: person, mobile: phone, email, city: "Delhi",
    mode: "Cash - coordinate with Trust", amount: "1500", frequency: "One-time", consent: true } })],
  ["Folk & Tribal Art", "ICA_STAFF_EMAIL", email => mission("/indian-folk-tribal-art/submissions", { form: "volunteer", fields: { name: person, phone, email, state: "Delhi",
    district: "Delhi", interest: "Cultural events", availability: "Weekends", consent: true } })],
  ["Aviral Ganga", "AG_STAFF_EMAIL", email => mission("/aviral-ganga/submissions", { formKey: "volunteer", fields: { ...answers(aviralGangaForms.volunteer.fields, email), whatsappOptIn: true, consent: true } })],
  ["Vaidhyashala Clinic", "VCL_TEAM_EMAIL", email => mission("/vaidhyashala-clinic/submissions", { form: "enquiry", fields: { fullName: person, mobile: phone, email, city: "Delhi",
    topic: "Clinic Location / Timings", message: "What are the timings?", consent: true } })],
  ["Yogshala Clinic", "YSC_TEAM_EMAIL", email => mission("/the-yogshala-clinic/submissions", { form: "enquiry", consent: true, whatsappOptIn: true, values: answers(yscForms.enquiry.fields, email) })],
  ["Yogshala Jobs", "YJ_TEAM_EMAIL", email => multipart("/yogshala-jobs/submissions", { form: "enquiry", idempotencyKey: randomUUID(), consent: true, whatsappOptIn: true,
    values: answers(yjForms.enquiry.fields, email) })],
  ["ICOA", "ICOA_TEAM_EMAIL", email => mission("/icoa/submissions", { form: "general", consent: true, whatsappOptIn: true, values: answers(icoaForms.general.fields, email) })],
  ["AcharyaJiOnline", "AJO_TEAM_EMAIL", email => mission("/acharyaji-online/submissions", { form: "booking", consent: true, whatsappOptIn: true, feeAcknowledged: false,
    values: answers(ajoForms.booking.fields, email) })],
  ["Blog contributor", "BLOG_STAFF_EMAIL", email => json("/blog/contributors", { fullName: person, email, profession: "Researcher", primaryCategory: "Nature & Environment",
    bio: "Writes about rivers.", consent: true }, { "X-Form-Ticket": ticket() })],
];

function captureMail(context: TestContext) {
  const transport = nodemailer.createTransport({ streamTransport: true });
  context.mock.method(transport, "sendMail", async (message: { to: string | string[]; subject: string }) => { sent.push({ to: String(message.to), subject: message.subject }); });
  context.mock.method(nodemailer, "createTransport", () => transport);
}

/** Why a person gets no WhatsApp from a form */
const noWhatsApp: Record<string, string> = {
  CSR: "asks for no mobile", Campus: "asks for no mobile", "TGMY updates": "asks for no mobile", "Katha updates": "chose email", "Blog contributor": "asks for no mobile",
  "Vaidhyashala Clinic": "waits for the approved template",
};
/** These two forms take only Gmail addresses (intakeGmail); every other form is sent an office address */
const gmailOnly = new Set(["NGT Farms", "Swachh Bharat"]);
/** Sends every form once and waits until each person and each expected team mailbox and number has its message */
async function round(name: string, teamOf: (box: TeamInboxKey) => string, numbersOf: (box: TeamInboxKey) => string[]) {
  sent.length = 0;
  whatsapps.length = 0;
  const people = forms.map(([label], index) => "fixture." + name + index + (gmailOnly.has(label) ? "@gmail.com" : "@office.example.test")), phones = forms.map(newPhone);
  const refused: string[] = [];
  for (const [index, [label, , send]] of forms.entries()) {
    await counters().deleteMany({});
    phone = phones[index];
    const response = await send(people[index]);
    // 204 is how a form answers a bot; only the payment webhook uses it for success
    if (!(label === "Donation" ? [204] : [200, 201]).includes(response.status)) refused.push(label + ": " + response.status + " " + await response.text());
  }
  assert.deepEqual(refused, []);
  const count = (address: string) => sent.filter(mail => mail.to === address).length;
  const expected = new Map<string, string[]>();
  for (const [label, box] of forms) expected.set(teamOf(box), [...expected.get(teamOf(box)) ?? [], label]);
  const messages = (number: string) => whatsapps.filter(message => message.to === number).length;
  const alerts = new Map<string, string[]>();
  for (const [label, box] of forms) for (const number of numbersOf(box)) alerts.set(number, [...alerts.get(number) ?? [], label]);
  const waiting = () => [
    ...forms.flatMap(([label], index) => count(people[index]) ? [] : [label + " → person"]),
    ...[...expected].flatMap(([address, labels]) => count(address) < labels.length ? [labels.join("/") + " → " + address] : []),
    ...forms.flatMap(([label], index) => messages("91" + phones[index]) || label in noWhatsApp ? [] : [label + " → person's WhatsApp"]),
    ...[...alerts].flatMap(([number, labels]) => messages(number) < labels.length ? [labels.join("/") + " → WhatsApp " + number] : []),
  ];
  for (let tries = 0; tries < 80 && waiting().length; tries++) await setTimeout(250);
  assert.deepEqual(waiting(), [], name + ": messages that never arrived");
  await setTimeout(3200); // one more worker round: nothing is sent twice
  for (const [index, [label]] of forms.entries()) assert.equal(count(people[index]), 1, label + " → person, once");
  for (const [address, labels] of expected) assert.equal(count(address), labels.length, address + " gets " + labels.join(", "));
  assert.equal(sent.length, forms.length * 2, "no other mailbox: " + sent.map(mail => mail.to).filter(to => !people.includes(to) && !expected.has(to)).join(", "));
  for (const [index, [label]] of forms.entries()) assert.equal(messages("91" + phones[index]), label in noWhatsApp ? 0 : 1, label + " → person's WhatsApp");
  for (const [number, labels] of alerts) assert.equal(messages(number), labels.length, "WhatsApp " + number + " gets " + labels.join(", "));
  assert.deepEqual(whatsapps.filter(({ to }) => !alerts.has(to) && !phones.includes(to.slice(2))), [], "no other number");
  assert.deepEqual(whatsapps.filter(({ text }) => !text.trim() || /\{\{|undefined|\[object/.test(text)), [], "every WhatsApp is filled in");
}

test("every form messages the person and its own team by email and WhatsApp; an empty box uses the default one, never another team's", async context => {
  captureMail(context);
  assert.deepEqual([...new Set(forms.map(([, box]) => box))].sort(), [...boxKeys].sort(), "every mailbox in Settings has a form here");
  assert.deepEqual(RUNTIME_SETTINGS.filter(entry => entry.group === "teamWhatsApp").map(entry => entry.key), ["ADMIN_WHATSAPP_NUMBERS", ...boxKeys.map(teamPhoneKey)], "every mailbox has a WhatsApp number");
  // No *_NOTIFICATIONS_ENABLED is set: all alerts are on without configuration
  stops.push(...[startBoeNotifications, startIhexNotifications, startPhweNotifications, startMbmaNotifications, startNgtFarmsNotifications, startIcaNotifications, startAnnSewaNotifications,
    startBlogNotifications, startClinicNotifications, startSsbsNotifications, startAviralGangaNotifications, startBdweNotifications, startAgritechNotifications].map(start => start(config)));

  // Arogya Mantra sends only wording that a Superadmin approved in Message Templates
  await database().collection<{ _id: string }>("ngt_message_templates").insertMany(["reg", "enq"].flatMap(code => ["visitor", "staff"].map(audience => (
    { _id: "wa.am." + code + "." + audience, channel: "whatsapp", enabled: true, deletedAt: null, approvalStatus: "approved" }))));
  await round("own", boxOf, box => [numberOf(box)]);
  // Each form also shows as new beside its own page in the admin's menu
  const links = await database().collection<{ link: string }>("ngt_admin_notifications").distinct("link");
  assert.deepEqual([...new Set(links.map(link => link.split("?")[0]))].sort(), [
    "/acharyaji-online-submissions", "/agritech-innovate-india-submissions", "/ann-sewa-submissions", "/applications-ai-response", "/aviral-ganga-submissions",
    "/bharat-development-welfare-expo-submissions", "/bharat-organic-expo-submissions", "/blogs", "/donations", "/film-festival-submissions",
    ...["ayush", "ayushProvider", "campus", "contact", "csr", "kathaSewa", "kathaUpdate", "member", "support", "tgmyEnquiry", "tgmyUpdate", "volunteer"].map(kind => "/forms/" + kind),
    "/icoa-submissions", "/ihwe-2027", "/indian-folk-tribal-art-submissions", "/indo-himalayan-expo-submissions", "/meri-beti-mera-abhiman-submissions",
    "/ngt-farms-submissions", "/punjab-health-wellness-expo-submissions", "/swachh-swasth-bharat-submissions", "/the-yogshala-clinic-submissions",
    "/vaidhyashala-clinic-submissions", "/yogshala-jobs-submissions",
  ]);
  // Only one team has its own mailbox and number: the others share the defaults
  for (const key of boxKeys) if (key !== "BOE_STAFF_EMAIL") config[key] = config[teamPhoneKey(key)] = undefined;
  await round("shared", box => box === "BOE_STAFF_EMAIL" ? boxOf(box) : defaultBox, box => box === "BOE_STAFF_EMAIL" ? [numberOf(box)] : defaultNumbers);
});

test("every variant of a mission form fills both emails and the team WhatsApp from its required answers alone", async () => {
  const email = "fixture.variant@gmail.com", started = new Date();
  type Definition = { fields: Field[]; noteRequired?: boolean };
  const packets: [string, Promise<Response>][] = [];
  const add = (label: string, path: string, packet: Record<string, unknown>, definition: Definition, extra: Record<string, unknown> = {}) => {
    const fields = { ...answers(definition.fields, email), consent: true, ...(definition.noteRequired && { message: "Example message" }), ...extra };
    packets.push([label, path === "/bdwe/submissions" ? multipart(path, { idempotencyKey: randomUUID(), ...packet, fields }) : mission(path, { ...packet, fields })]);
  };
  const each = <T extends Definition>(definitions: Record<string, T>, run: (key: string, definition: T) => void) => { for (const [key, definition] of Object.entries(definitions)) run(key, definition); };
  const flush = async () => {
    await counters().deleteMany({});
    const refused: string[] = [];
    for (const [label, response] of packets.splice(0)) if ((await response).status !== 201) refused.push(label + ": " + (await response).status + " " + await (await response).text());
    assert.deepEqual(refused, []);
  };
  for (const interest of boeForms["23"].fields.find(field => field.key === "interest")!.options!) add("BOE " + interest, "/boe/2027/enquiries", { screen: "23" }, boeForms["23"], { interest });
  each(boeForms, (screen, form) => add("BOE " + screen, "/boe/2027/" + (screen === "28" ? "registrations" : "enquiries"), { screen }, form, { mobile_number: newPhone() }));
  await flush();
  each(ihexForms, (screen, form) => add("IHEX " + screen, "/ihex/2027/submissions", { screen }, form));
  each(phweForms, (screen, form) => add("PHWE " + screen, "/phwe/2018/submissions", { screen }, form));
  each(bdweDefinitions, (form, definition) => add("BDWE " + form, "/bdwe/submissions", { form }, definition));
  await flush();
  each(mbmaForms, (form, definition) => add("MBMA " + form, "/meri-beti-mera-abhiman/submissions", { form }, definition, { mobile: phone }));
  each(ngtFarmsForms, (form, definition) => add("NGTF " + form, "/ngt-farms/submissions", { form }, definition, { mobile: phone }));
  each(ssbsForms, (form, definition) => add("SSBS " + form, "/swachh-swasth-bharat/submissions", { form }, definition));
  await flush();
  each(annSewaForms.forms, (form, definition) => add("Ann Sewa " + form, "/ann-sewa/submissions", { form }, definition, { mobile: phone, ...(form === "donate" && { mode: "Cash - coordinate with Trust" }) }));
  each(icaForms, (form, definition) => add("ICA " + form, "/indian-folk-tribal-art/submissions", { form }, definition, { phone }));
  each(aviralGangaForms, (formKey, definition) => add("AG " + formKey, "/aviral-ganga/submissions", { formKey }, definition));
  await flush();

  type Channel = "visitorEmail" | "staffEmail" | "staffWhatsApp";
  const filled = <Row>(build: (row: Row, channel: Channel, config: Config) => { html?: string; text: string } | null) => (row: unknown, channel: Channel) => {
    const message = build(row as Row, channel, config);
    return Boolean(channel === "staffWhatsApp" ? message?.text.trim() && !message.text.includes("{{") : message?.html);
  };
  const builders = { boeDelivery: filled(buildBoeMessage), ihexDelivery: filled(buildIhexMessage), phweDelivery: filled(buildPhweMessage), bdweDelivery: filled(buildBdweMessage),
    mbmaDelivery: filled(buildMbmaMessage), ngtfDelivery: filled(buildNgtFarmsMessage), ssbsDelivery: filled(buildSsbsMessage), annSewaDelivery: filled(buildAnnSewaMessage),
    icaDelivery: filled(buildIcaMessage), agDelivery: filled(buildAgMessage) };
  const rows = await database().collection("ngt_public_intake").find({ createdAt: { $gte: started } }).toArray();
  const empty: string[] = [], seen = new Set<string>();
  for (const row of rows) {
    const [path, build] = Object.entries(builders).find(([key]) => row[key]) ?? [];
    if (!path || !build) { empty.push(row.data.enquiryType + ": no delivery"); continue; }
    seen.add(path);
    for (const channel of ["visitorEmail", "staffEmail", "staffWhatsApp"] as const) {
      const label = path + " " + (row.data.messageId ?? row.data.form) + " " + channel;
      if (!row[path][channel]) empty.push(label + " is not queued");
      if (!build(row, channel)) empty.push(label + " has no text");
    }
  }
  assert.deepEqual([...seen].sort(), Object.keys(builders).sort());
  assert.deepEqual(empty, []);
});

test("every variant of the clinic, jobs, ICOA and AcharyaJiOnline forms reaches the person and the team", async context => {
  // A new SMTP login opens a new connection, which the capture below replaces
  config.SMTP_USER = "second";
  captureMail(context);
  sent.length = whatsapps.length = 0;
  const posts: [string, (email: string) => Promise<Response>][] = [
    ...Object.entries(yjForms).map(([form, { fields }]): [string, (email: string) => Promise<Response>] => ["YJ " + form, email => multipart("/yogshala-jobs/submissions",
      { form, idempotencyKey: randomUUID(), consent: true, whatsappOptIn: false, values: answers(fields, email) })]),
    ...Object.entries(yscForms).map(([form, { fields }]): [string, (email: string) => Promise<Response>] => ["YSC " + form, email => mission("/the-yogshala-clinic/submissions",
      { form, consent: true, values: answers(fields, email) })]),
    ...Object.entries(icoaForms).map(([form, { fields }]): [string, (email: string) => Promise<Response>] => ["ICOA " + form, email => mission("/icoa/submissions",
      { form, consent: true, whatsappOptIn: false, values: { ...answers(fields, email), phone } })]),
    // The fee form continues a provider's own registration; tests/ajo.test.ts covers it
    ...Object.entries(ajoForms).filter(([form]) => form !== "fee").map(([form, { fields }]): [string, (email: string) => Promise<Response>] => ["AJO " + form, email => mission("/acharyaji-online/submissions",
      { form, consent: true, whatsappOptIn: false, feeAcknowledged: form === "vendor", values: answers(fields, email) })]),
    ...Object.entries({ appointment: { service: "Wellness Guidance" }, free: { relation: "Self", service: "Not Sure" }, enquiry: { topic: "Clinic Location / Timings", message: "What are the timings?" } })
      .map(([form, extra]): [string, (email: string) => Promise<Response>] => ["VCL " + form, email => mission("/vaidhyashala-clinic/submissions",
        { form, fields: { fullName: person, mobile: phone, email, city: "Delhi", consent: true, ...extra } })]),
  ];
  const refused: string[] = [], references: string[] = [];
  for (const [index, [label, send]] of posts.entries()) {
    await counters().deleteMany({});
    const response = await send("fixture.direct" + index + "@gmail.com"), body = await response.text();
    if (response.status !== 201) refused.push(label + ": " + response.status + " " + body);
    references.push(/"reference":"([^"]+)"/.exec(body)?.[1] ?? "no reference: " + label);
  }
  assert.deepEqual(refused, []);
  const missing = () => posts.flatMap(([label], index) => [
    ...(sent.filter(mail => mail.to === "fixture.direct" + index + "@gmail.com").length === 1 ? [] : [label + " → person"]),
    ...(sent.filter(mail => mail.to === defaultBox && mail.subject.includes(references[index])).length === 1 ? [] : [label + " → team"]),
    ...defaultNumbers.filter(number => whatsapps.filter(({ to, text }) => to === number && text.includes(references[index])).length !== 1).map(number => label + " → team WhatsApp " + number),
  ]);
  for (let tries = 0; tries < 80 && missing().length; tries++) await setTimeout(250);
  assert.deepEqual(missing(), []);
});

test("the job index keeps the forms collection inside MongoDB's 64-index limit, serves the workers, and a full collection only logs", async () => {
  const intake = database().collection("ngt_public_intake");
  const names = (await intake.indexes()).map(index => index.name);
  assert.ok(names.includes("delivery_jobs"));
  assert.ok(names.length <= 60, names.length + " indexes");
  const plan = JSON.stringify(await intake.find({ deletedAt: null, "bdweDelivery.staffEmail.state": "pending", "bdweDelivery.staffEmail.nextAt": { $lte: new Date() } }).explain("queryPlanner"));
  assert.match(plan, /"indexName":"delivery_jobs"/);

  await intake.dropIndex("delivery_jobs");
  await intake.createIndexes(Array.from({ length: 65 - names.length }, (_item, index) => ({ key: { ["filler" + index]: 1 as const } })));
  await assert.rejects(intake.createIndex({ oneMore: 1 }), { code: 67 });
  await deliveryJobIndex();
  assert.equal((await intake.indexes()).length, 64);
});
