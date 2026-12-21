import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { yogshalaClinicSubmission } from "../src/secure/yogshalaClinicIntake.ts";

function futureDate(daysAhead = 7): string {
  const date = new Date(Date.now() + daysAhead * 86_400_000);
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

const uuid = "11111111-2222-4333-8444-555555555555";

test("accepts valid ayurveda consultation submission and normalizes Indian mobile", () => {
  const parsed = yogshalaClinicSubmission.safeParse({
    form: "ayurveda",
    idempotencyKey: uuid,
    consent: true,
    whatsappOptIn: true,
    values: {
      name: "  Aarav   Sharma ",
      mobile: "9876543210",
      email: "aarav@example.com",
      date: futureDate(5),
      time: "Morning",
      visit: "In-clinic",
      support: "Prefer to discuss privately",
      patient: "Myself",
    },
  });
  assert.equal(parsed.success, true);
  if (!parsed.success) return;
  assert.equal(parsed.data.name, "Aarav   Sharma");
  assert.equal(parsed.data.mobile, "+919876543210");
  assert.equal(parsed.data.email, "aarav@example.com");
  assert.equal(parsed.data.whatsappOptIn, true);
});

test("accepts valid enquiry submission and normalizes CRLF message text", () => {
  const parsed = yogshalaClinicSubmission.safeParse({
    form: "enquiry",
    idempotencyKey: uuid,
    consent: true,
    values: {
      name: "Meera Nair",
      mobile: "09876543210",
      email: "",
      support: "",
      topic: "Yoga consultation",
      message: "Line one\r\n  Line two  ",
    },
  });
  assert.equal(parsed.success, true);
  if (!parsed.success) return;
  assert.equal(parsed.data.mobile, "+919876543210");
  assert.equal(parsed.data.email, "");
  assert.equal(parsed.data.whatsappOptIn, false);
  assert.equal(parsed.data.data.message, "Line one\nLine two");
});

test("rejects missing consent, past date, invalid mobile, and unexpected keys", () => {
  const noConsent = yogshalaClinicSubmission.safeParse({
    form: "yoga",
    idempotencyKey: uuid,
    consent: false,
    values: {
      name: "Rohan Verma",
      mobile: "9876543210",
      visit: "In-clinic",
      format: "Individual consultation",
    },
  });
  assert.equal(noConsent.success, false);

  const pastDate = yogshalaClinicSubmission.safeParse({
    form: "therapy",
    idempotencyKey: uuid,
    consent: true,
    values: {
      name: "Rohan Verma",
      mobile: "9876543210",
      date: "2020-01-01",
      visit: "In-clinic",
      interest: "Available therapies",
    },
  });
  assert.equal(pastDate.success, false);

  const badMobile = yogshalaClinicSubmission.safeParse({
    form: "panch",
    idempotencyKey: uuid,
    consent: true,
    values: {
      name: "Rohan Verma",
      mobile: "12345",
      visit: "Please advise",
      interest: "Initial assessment",
    },
  });
  assert.equal(badMobile.success, false);

  const extraKey = yogshalaClinicSubmission.safeParse({
    form: "enquiry",
    idempotencyKey: uuid,
    consent: true,
    values: {
      name: "Rohan Verma",
      mobile: "9876543210",
      topic: "General information",
      message: "Hello",
      injected: "evil",
    },
  });
  assert.equal(extraKey.success, false);
});

test("frontend forms.json and backend yogshalaClinicForms.json match exactly", () => {
  const backendForms = readFileSync(
    new URL("../src/secure/yogshalaClinicForms.json", import.meta.url),
    "utf8",
  );
  const frontendPath = new URL(
    "../../ngt_frontend/components/missions/the-yogshala-clinic/forms.json",
    import.meta.url,
  );
  const frontendForms = readFileSync(frontendPath, "utf8");
  assert.equal(backendForms, frontendForms);
});

test("yogshalaClinicTopic is allowed in contact topic filter and excluded from generic contact inbox/export", () => {
  const formsSource = readFileSync(
    new URL("../src/secure/forms.ts", import.meta.url),
    "utf8",
  );
  const occurrences = formsSource.match(/annSewaTopic,\s*yogshalaClinicTopic/g) ?? [];
  assert.equal(
    occurrences.length,
    3,
    "expected yogshalaClinicTopic in topicFor, admin list $nin, and admin export $nin",
  );
});

test("frontend and backend yogshalaClinicContent.json stay byte-identical", () => {
  const backendContent = readFileSync(
    new URL("../src/models/site_pages/yogshalaClinicContent.json", import.meta.url),
    "utf8",
  );
  const frontendContent = readFileSync(
    new URL("../../ngt_frontend/components/missions/the-yogshala-clinic/yogshalaClinicContent.json", import.meta.url),
    "utf8",
  );
  assert.equal(backendContent, frontendContent);
});
