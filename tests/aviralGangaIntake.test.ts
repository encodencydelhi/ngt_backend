import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { parseAviralGangaSubmission, type AviralGangaFormKey } from "../src/secure/aviralGangaIntake.ts";
import { activityDateRange } from "../src/secure/formRules.ts";

const volunteer = {
  full_name: "  test VOLUNTEER  ",
  mobile_number: "6" + "0".repeat(8) + "1",
  email_address: "Volunteer+Test@EXAMPLE.test",
  city_state: "Haridwar, Uttarakhand",
  volunteer_interest: "Field volunteering",
  availability: "Weekends",
  consent: true,
};

function parse(fields: Record<string, unknown>, formKey: AviralGangaFormKey = "volunteer") {
  return parseAviralGangaSubmission({ formKey, idempotencyKey: randomUUID(), fields });
}

test("Ganga volunteer normalizes contact details, preserves Indian scripts and keeps optional fields optional", () => {
  const result = parse(volunteer);
  assert.equal(result.name, "Test Volunteer");
  assert.equal(parse({ ...volunteer, full_name: "anne-mARIE o’neil" }).name, "Anne-Marie O'Neil");
  assert.equal(result.email, "volunteer+test@example.test");
  assert.equal(result.mobile, "+91" + volunteer.mobile_number);
  assert.equal(result.data.whatsappOptIn, false);
  assert.equal(result.data.message, undefined);
  const second = parse({
    ...volunteer, mobile_number: result.mobile, full_name: "परीक्षण सदस्य", city_state: "हरिद्वार",
    message: "x".repeat(1500), whatsappOptIn: true,
  });
  assert.equal(second.name, "परीक्षण सदस्य");
  assert.equal(second.mobile, result.mobile);
  assert.equal(second.data.whatsappOptIn, true);
});

test("Ganga volunteer rejects blank, missing, malformed and out-of-range fields", () => {
  for (const key of Object.keys(volunteer)) {
    for (const invalid of [undefined, null, "   "]) {
      assert.throws(() => parse({ ...volunteer, [key]: invalid }), { status: 422 }, key);
    }
  }
  const badValues = {
    full_name: ["A", "Test1", "A".repeat(81)],
    mobile_number: [volunteer.mobile_number.slice(1), volunteer.mobile_number + "2", "5" + "0".repeat(9), "9".repeat(10), "+91" + "9".repeat(10), "+44" + volunteer.mobile_number],
    email_address: ["a@@example.test", "a..b@example.test", "a@-example.test", "a@example"],
    city_state: ["123", "!,", "A".repeat(201)],
    volunteer_interest: ["Unknown"],
    availability: ["Unknown"],
    message: ["x".repeat(1501)],
    consent: [false, "true"],
    whatsappOptIn: ["true"],
  };
  for (const [key, invalid] of Object.entries(badValues)) {
    for (const value of invalid) assert.throws(() => parse({ ...volunteer, [key]: value }), { status: 422 }, key);
  }
});

const contact = {
  full_name: volunteer.full_name, email_address: volunteer.email_address, mobile_number: volunteer.mobile_number,
  city_state: "Haridwar, Uttarakhand 249401", consent: true,
};
const drive = {
  ...contact, organisation: "Example School", city_state: "Ghat 2, Haridwar",
  activity_type: "River & Ghat Care", message: "Plan a clean-up.",
};
const csr = {
  ...contact, organisation: "Test Group", designation: "Coordinator",
  partnership_interest: "Community mobilisation", message: "Discuss a project.",
};
const donation = { ...contact, indicative_amount: "1000" };
const pledge = { full_name: contact.full_name, city_state: "249401", consent: true };

test("all Aviral Ganga forms validate names, location, email, consent and the applicable phone fields", () => {
  const forms = { volunteer, drive, csr, donation, pledge };
  for (const formKey of Object.keys(forms) as AviralGangaFormKey[]) {
    const fields = forms[formKey];
    const result = parse(fields, formKey);
    assert.equal(result.name, "Test Volunteer");
    assert.equal(result.mobile, formKey === "pledge" ? "" : "+91" + contact.mobile_number);
    const invalid = [
      { full_name: "Test1" }, { full_name: " " }, { city_state: "12345" }, { city_state: "012345" },
      { city_state: "1234567" }, { city_state: "Delhi 12345" }, { email_address: "bad..name@example.test" }, { consent: false },
    ];
    for (const change of invalid) {
      assert.throws(() => parse({ ...fields, ...change }, formKey), { status: 422 }, formKey);
    }
    if (formKey !== "pledge") {
      for (const mobile_number of ["", "612345678", "5" + "1".repeat(9), "9".repeat(10), contact.mobile_number + "1"]) {
        assert.throws(() => parse({ ...fields, mobile_number }, formKey), { status: 422 });
      }
    }
  }
  assert.equal(parse(pledge, "pledge").email, "");
  assert.throws(() => parse({ ...pledge, whatsappOptIn: true }, "pledge"), { status: 422 });
  assert.equal(parse({ ...donation, city_state: "" }, "donation").data.city_state, undefined);
});

test("activity dates use India time and participation and contribution values are bounded whole numbers", () => {
  const { min, max } = activityDateRange();
  for (const preferred_date of [min, max]) assert.equal(parse({ ...drive, preferred_date }, "drive").data.preferred_date, preferred_date);
  for (const preferred_date of ["2000-01-01", "2099-12-31", "2026-02-30"]) {
    assert.throws(() => parse({ ...drive, preferred_date }, "drive"), { status: 422 });
  }
  for (const value of [0, -5, 1.5, "1e3", "0x10", "10000001"]) {
    assert.throws(() => parse({ ...drive, estimated_participants: value }, "drive"), { status: 422 });
    assert.throws(() => parse({ ...donation, indicative_amount: value }, "donation"), { status: 422 });
  }
  assert.equal(parse({ ...drive, estimated_participants: "1" }, "drive").data.estimated_participants, 1);
  assert.equal(parse({ ...donation, indicative_amount: "10000000" }, "donation").data.indicative_amount, 10_000_000);
});

test("community and CSR requests require meaningful organisation, selection and message fields", () => {
  for (const change of [{ organisation: "123" }, { message: " " }, { message: "..." }]) {
    assert.throws(() => parse({ ...drive, ...change }, "drive"), { status: 422 });
    assert.throws(() => parse({ ...csr, ...change }, "csr"), { status: 422 });
  }
  assert.throws(() => parse({ ...drive, activity_type: "unknown" }, "drive"), { status: 422 });
  assert.throws(() => parse({ ...csr, partnership_interest: "unknown" }, "csr"), { status: 422 });
  assert.throws(() => parse({ ...csr, designation: "!!" }, "csr"), { status: 422 });
  for (const indicative_budget of ["-500", "0", "12,34", "unknown", "4-1 lakh", "2 crore to 10 lakh"]) {
    assert.throws(() => parse({ ...csr, indicative_budget }, "csr"), { status: 422 });
  }
  for (const indicative_budget of ["₹1,50,000", "2–5 lakh", "INR 1.5 crore"]) {
    assert.equal(parse({ ...csr, indicative_budget }, "csr").data.indicative_budget, indicative_budget);
  }
});
