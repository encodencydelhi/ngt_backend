import { z } from "zod";
import { HttpError, parse } from "./http.ts";
import { database } from "./store.ts";
import { email, mobile, name, text } from "./validation.ts";

export const yogaTopic = "The Grand Master of Yoga";
export const yogaInbox = "/yoga-championship-enquiries";

const common = {
  name, email: email.optional(), phone: mobile, city: text(2, 100),
  consent: z.literal(true), whatsappOptIn: z.boolean().optional(),
};
const enquiry = z.discriminatedUnion("role", [
  z.strictObject({ ...common, role: z.enum(["Participant", "Partner", "Coordinator"]), message: text(2, 1600) }),
  z.strictObject({ ...common, role: z.literal("Updates") }).refine(
    (fields) => Boolean(fields.email || fields.whatsappOptIn),
    { path: ["email"], message: "Provide an email address or opt in to WhatsApp updates" },
  ),
]);

export async function parseYogaEnquiry(input: unknown) {
  const data = parse(enquiry, input);
  const page = await database().collection("ngt_site_pages").findOne(
    { key: "grandMasterYoga" }, { projection: { publish: 1, "sections.enquiry.isActive": 1 } },
  );
  if (page?.publish?.status === "Draft" || page?.publish?.visibility === "Private" || page?.sections?.enquiry?.isActive === false) {
    throw new HttpError(403, "The championship enquiry form is currently closed.");
  }
  return {
    ...data, enquiryType: yogaTopic, ownerQueue: "TGMY Operations",
    message: data.role === "Updates" ? "Requested championship registration updates." : data.message,
  };
}
