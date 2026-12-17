import assert from "node:assert/strict";
import test from "node:test";
import { ObjectId } from "mongodb";
import { buildAgMessage, initialAgDelivery } from "../src/secure/aviralGangaNotifications.ts";
import type { Config } from "../src/secure/env.ts";

const baseConfig = {
  NODE_ENV: "production",
  AG_NOTIFICATIONS_ENABLED: true,
  SMTP_HOST: "smtp.example.org",
  SMTP_FROM: "noreply@namogange.org",
  FORM_NOTIFY_EMAIL: "team@namogange.org",
  WEBSITE_URL: "https://www.namogange.org",
  ADMIN_ORIGIN: "https://admin.namogange.org",
} as Config;

const settings = { visitorEmail: true, visitorWhatsApp: true, teamEmail: true, teamWhatsApp: false };

test("Aviral Ganga emails use Ayush Mitra renderEmail layout across all 5 flows", () => {
  const cases = [
    { messageId: "AG-VOL", ref: "AG-VOL-2026-ABC123", officialPath: "/join/volunteer", data: { city_state: "Haridwar, UK", volunteer_interest: "Field volunteering", availability: "Weekends", message: "Can join weekends" } },
    { messageId: "AG-DRV", ref: "AG-DRV-2026-ABC124", officialPath: "/contact", data: { organisation: "Ganga Club", city_state: "Rishikesh", activity_type: "River & Ghat Care", preferred_date: "2026-06-05", estimated_participants: 40, message: "Clean-up drive" } },
    { messageId: "AG-CSR", ref: "AG-CSR-2026-ABC125", officialPath: "/csr-partnerships", data: { organisation: "Acme Corp", designation: "CSR Lead", city_state: "Delhi", partnership_interest: "Project funding", indicative_budget: "5L", message: "CSR proposal" } },
    { messageId: "AG-DON", ref: "AG-DON-2026-ABC126", officialPath: "/donate/aviral-ganga", data: { city_state: "Varanasi", indicative_amount: 2500, message: "Ghat care" } },
    { messageId: "AG-PLG", ref: "AG-PLG-2026-ABC127", officialPath: "/contact", data: { city_state: "Prayagraj" } },
  ];

  for (const item of cases) {
    const row = {
      _id: new ObjectId(),
      reference: item.ref,
      name: "Asha <script>alert(1)</script>",
      email: "asha@example.org",
      mobile: item.messageId === "AG-PLG" ? "" : "+919876543210",
      createdAt: new Date("2026-06-01T10:00:00Z"),
      data: { messageId: item.messageId, officialPath: item.officialPath, whatsappOptIn: true, ...item.data },
      agDelivery: {},
      deletedAt: null,
    };

    const visitor = buildAgMessage(row, "visitorEmail", baseConfig);
    assert.ok(visitor?.html, `${item.messageId} visitorEmail should render HTML`);
    assert.match(visitor.html, /AVIRAL GANGA/);
    assert.match(visitor.html, /What happens next/);
    assert.match(visitor.html, /Visit Aviral Ganga/);
    assert.doesNotMatch(visitor.html, /<script>/);

    const staff = buildAgMessage(row, "staffEmail", baseConfig);
    assert.ok(staff?.html, `${item.messageId} staffEmail should render HTML`);
    assert.match(staff.html, /Open in Admin/);
    assert.match(staff.html, /Reply to /);
    assert.doesNotMatch(staff.html, /<script>/);
  }
});

test("Ganga pledge never queues or builds visitor WhatsApp", () => {
  const row = {
    _id: new ObjectId(),
    reference: "AG-PLG-2026-XYZ999",
    name: "Rohan",
    email: "rohan@example.org",
    mobile: "",
    createdAt: new Date("2026-06-01T10:00:00Z"),
    data: { messageId: "AG-PLG", officialPath: "/contact", city_state: "Kanpur", whatsappOptIn: true },
    agDelivery: {},
    deletedAt: null,
  };

  assert.equal(buildAgMessage(row, "visitorWhatsApp", baseConfig), null);
  const delivery = initialAgDelivery(baseConfig, settings, { formKey: "pledge", email: "rohan@example.org", data: { whatsappOptIn: true } }, new Date());
  assert.equal(delivery.visitorWhatsApp, undefined);
  assert.equal(delivery.visitorEmail?.state, "pending");
  assert.equal(delivery.staffEmail?.state, "pending");
});
