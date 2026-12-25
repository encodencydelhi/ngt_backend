import assert from "node:assert/strict";
import { test } from "node:test";
import nodemailer from "nodemailer";
import { embedEmailArtwork, renderEmail } from "../src/secure/emailLayout.ts";

const spec = {
  title: "ICOA", preheader: "Received", department: "ICOA", eyebrow: "ICOA", headline: "Received",
  headlineAccent: "", greeting: "Hello", intro: ["Thank you"], reference: { label: "Reference", value: "TEST" },
};

test("ICOA visitor and staff letters embed both default images in the MIME message", async () => {
  const transport = nodemailer.createTransport({ streamTransport: true, buffer: true });
  for (const recipient of ["visitor", "staff"]) {
    const rendered = renderEmail({ ...spec, department: "ICOA " + recipient });
    const email = { text: rendered.text, ...embedEmailArtwork(rendered.html) };
    const { message } = await transport.sendMail({ from: "a@example.test", to: "b@example.test", ...email });
    const mime = message.toString().replace(/=\r?\n/g, "");
    assert.match(mime, /multipart\/related/);
    assert.equal(email.attachments.length, 2);
    for (const image of email.attachments) {
      assert.ok(mime.includes("cid:" + image.cid));
      assert.ok(mime.includes("Content-ID: <" + image.cid + ">"));
      assert.ok(mime.includes(image.content.toString("base64").slice(0, 40)));
    }
  }
});

test("custom artwork stays remote and embedding is idempotent", () => {
  const logoUrl = "https://example.test/custom.png";
  const email = embedEmailArtwork(renderEmail({ ...spec, logoUrl }).html);
  assert.ok(email.html.includes(logoUrl));
  assert.equal(email.attachments.length, 1);
  assert.equal(embedEmailArtwork(email.html).attachments.length, 0);
});
