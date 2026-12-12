import { Router, type Request, type Response } from "express";
import { ObjectId } from "mongodb";
import { z } from "zod";
import type { createAuth } from "./auth.ts";
import { HttpError, parse } from "./http.ts";
import { objectId, pagination, text } from "./validation.ts";
import { audit, database } from "./store.ts";

/**
 * Careers: the openings shown on the website's Careers page.
 * Applications arrive through the shared public intake (forms.ts, kind "career") and are read in Admin → Forms.
 * Openings are never deleted: archiving hides one, restoring brings it back.
 */
export const employmentTypes = ["Full-time", "Part-time", "Contract", "Internship", "Volunteer"] as const;
const statuses = ["OPEN", "CLOSED", "DRAFT"] as const;

type Opening = {
  _id: ObjectId; title: string; department: string; location: string; employmentType: typeof employmentTypes[number];
  experience: string; salary: string; summary: string; responsibilities: string[]; requirements: string[];
  status: typeof statuses[number]; sortOrder: number; version: number;
  createdAt: Date; updatedAt: Date; createdBy?: ObjectId | null; updatedBy?: ObjectId | null;
  deletedAt: Date | null; deletedBy?: ObjectId | null;
};

const openings = () => database().collection<Opening>("ngt_career_openings");
const empty = z.strictObject({});
const points = z.array(text(2, 300)).max(15);
const fields = {
  title: text(2, 120), department: text(0, 80), location: text(2, 120), employmentType: z.enum(employmentTypes),
  experience: text(0, 60), salary: text(0, 60), summary: text(0, 600), responsibilities: points, requirements: points,
  status: z.enum(statuses), sortOrder: z.number().int().min(0).max(999),
};
const createInput = z.strictObject(fields);
const updateInput = z.strictObject({ ...Object.fromEntries(Object.entries(fields).map(([key, schema]) => [key, schema.optional()])) as {
  [K in keyof typeof fields]: z.ZodOptional<typeof fields[K]> }, version: z.number().int().min(0) });

/** Starter openings, so the Careers page is never bare. Staff edit, close or archive them in Admin → Job Postings. */
const starterOpenings: Array<z.infer<typeof createInput>> = [
  {
    title: "Programme Coordinator – Ann Sewa", department: "Humanitarian Services", location: "Ghaziabad, Uttar Pradesh", employmentType: "Full-time",
    experience: "2–4 years", salary: "As per experience", status: "OPEN", sortOrder: 1,
    summary: "Plan and run dry ration kit distribution with care homes, volunteers and partner organisations across Delhi NCR.",
    responsibilities: [
      "Plan monthly distribution drives and keep stock, routes and beneficiary lists up to date.",
      "Coordinate volunteers and partner organisations on the ground.",
      "Keep records of kits distributed and share short reports with the programme team.",
    ],
    requirements: [
      "Graduate in social work, management or a related field.",
      "Experience in field coordination or community programmes.",
      "Comfortable in Hindi and English; two-wheeler and travel within Delhi NCR preferred.",
    ],
  },
  {
    title: "Social Media & Content Executive", department: "Communications", location: "Ghaziabad, Uttar Pradesh", employmentType: "Full-time",
    experience: "1–3 years", salary: "As per experience", status: "OPEN", sortOrder: 2,
    summary: "Tell the Trust's stories of sewa through posts, short videos and updates across our social channels and website.",
    responsibilities: [
      "Plan and publish posts, reels and stories for Instagram, Facebook, YouTube and LinkedIn.",
      "Cover events and missions with photos, short videos and captions.",
      "Write simple, accurate updates for the website and newsletters.",
    ],
    requirements: [
      "Strong writing in Hindi and English.",
      "Working knowledge of Canva or similar tools and basic video editing.",
      "A portfolio or links to content you have created.",
    ],
  },
  {
    title: "Health Camp Coordinator", department: "Health & Holistic Wellness", location: "Delhi NCR", employmentType: "Contract",
    experience: "2+ years", salary: "As per experience", status: "OPEN", sortOrder: 3,
    summary: "Organise community health camps with doctors, partner hospitals and local volunteers, from planning to follow-up.",
    responsibilities: [
      "Fix venues, dates and permissions with local partners.",
      "Coordinate doctors, screening supplies and volunteer teams on camp days.",
      "Record people screened and referrals, and follow up with partners.",
    ],
    requirements: [
      "Experience in health camps, hospital outreach or public health programmes.",
      "Good coordination and people skills.",
      "Willing to travel for camp days, including some weekends.",
    ],
  },
  {
    title: "Fundraising & CSR Intern", department: "CSR & Partnerships", location: "Ghaziabad, Uttar Pradesh (hybrid)", employmentType: "Internship",
    experience: "Students and fresh graduates", salary: "Stipend as per policy", status: "OPEN", sortOrder: 4,
    summary: "Support the partnerships team with research, proposals and follow-ups for CSR and institutional partners. Three to six months.",
    responsibilities: [
      "Research companies and foundations whose focus matches the Trust's missions.",
      "Help prepare proposals, project notes and partner updates.",
      "Maintain the partner contact tracker and schedule follow-ups.",
    ],
    requirements: [
      "Pursuing or recently completed a degree in management, social work, communications or a related field.",
      "Clear written English and good spreadsheet skills.",
      "Available for at least three months.",
    ],
  },
  {
    title: "Environment Programme Associate – Aviral Ganga", department: "Nature & Environment", location: "Varanasi, Uttar Pradesh", employmentType: "Full-time",
    experience: "1–3 years", salary: "As per experience", status: "OPEN", sortOrder: 5,
    summary: "Run river-care drives, clean-up campaigns and awareness sessions with schools, ghats and local communities along the Ganga.",
    responsibilities: [
      "Plan clean-up drives, tree planting and awareness sessions with local partners.",
      "Mobilise volunteers, schools and community groups for each activity.",
      "Record participation and before-and-after photos, and share short activity reports.",
    ],
    requirements: [
      "Degree in environmental science, social work or a related field.",
      "Experience in community mobilisation or environmental campaigns.",
      "Comfortable with outdoor field work and early-morning activities.",
    ],
  },
  {
    title: "Accounts & Administration Executive", department: "Finance & Administration", location: "Ghaziabad, Uttar Pradesh", employmentType: "Full-time",
    experience: "2–5 years", salary: "As per experience", status: "OPEN", sortOrder: 6,
    summary: "Keep the Trust's accounts, donation records and office administration accurate, on time and ready for audit.",
    responsibilities: [
      "Record donations, expenses and vendor payments, and reconcile bank statements.",
      "Prepare receipts, 80G records and monthly reports for the finance team.",
      "Handle office administration, purchase records and document filing.",
    ],
    requirements: [
      "B.Com or M.Com, with experience in accounts at an NGO or small organisation preferred.",
      "Working knowledge of Tally, Excel and GST/TDS basics.",
      "Careful with records and comfortable working with auditors.",
    ],
  },
];

function publicView(row: Opening) {
  return { id: row._id, title: row.title, department: row.department, location: row.location, employmentType: row.employmentType,
    experience: row.experience, salary: row.salary, summary: row.summary, responsibilities: row.responsibilities, requirements: row.requirements };
}

function adminView(row: Opening) {
  return { ...publicView(row), status: row.status, sortOrder: row.sortOrder, version: row.version,
    createdAt: row.createdAt, updatedAt: row.updatedAt, deletedAt: row.deletedAt };
}

export async function careerIndexes() {
  await openings().createIndex({ deletedAt: 1, status: 1, sortOrder: 1 });
  // Each starter opening has a fixed id and is written only if that id has never existed, so staff edits and archives are kept
  // and two instances starting together cannot duplicate one.
  const now = new Date();
  await openings().bulkWrite(starterOpenings.map((opening, index) => ({ updateOne: {
    filter: { _id: new ObjectId("6a1c0f0e" + String(index + 1).padStart(16, "0")) },
    update: { $setOnInsert: { ...opening, version: 0, createdAt: now, updatedAt: now, createdBy: null, updatedBy: null, deletedAt: null } },
    upsert: true,
  } })));
}

export function createCareers(auth: ReturnType<typeof createAuth>) {
  const router = Router();

  // Website: open roles only, in the order staff set.
  router.get("/careers/openings", async (req, res) => {
    parse(empty, req.query);
    const rows = await openings().find({ deletedAt: null, status: "OPEN" }).sort({ sortOrder: 1, createdAt: -1 }).limit(50).toArray();
    res.json({ items: rows.map(publicView) });
  });

  router.get("/careers/admin/openings", ...auth.requirePermission("career.read"), async (req, res) => {
    const query = parse(z.strictObject({ ...pagination, archived: z.enum(["true", "false"]).default("false"), status: z.enum(statuses).optional() }), req.query);
    const filter = { deletedAt: query.archived === "true" ? { $type: "date" as const } : null, ...(query.status && { status: query.status }) };
    const [total, items] = await Promise.all([openings().countDocuments(filter),
      openings().find(filter).sort({ sortOrder: 1, createdAt: -1 }).skip((query.page - 1) * query.limit).limit(query.limit).toArray()]);
    res.json({ total, items: items.map(adminView) });
  });

  router.get("/careers/admin/openings/:id", ...auth.requirePermission("career.read"), async (req, res) => {
    parse(empty, req.query);
    const { id } = parse(z.strictObject({ id: objectId }), req.params);
    const row = await openings().findOne({ _id: new ObjectId(id) });
    if (!row) throw new HttpError(404, "Opening not found");
    res.json(adminView(row));
  });

  router.post("/careers/admin/openings", ...auth.requirePermission("career.create"), async (req, res) => {
    parse(empty, req.query);
    const input = parse(createInput, req.body);
    const now = new Date(), actor = res.locals.actor._id as ObjectId;
    const row: Opening = { _id: new ObjectId(), ...input, version: 0, createdAt: now, updatedAt: now, createdBy: actor, updatedBy: actor, deletedAt: null };
    await openings().insertOne(row);
    await audit(req, "CAREER_OPENING_CREATED", "career", row._id.toHexString(), undefined, { title: row.title, status: row.status });
    res.status(201).json(adminView(row));
  });

  const change = (operation: "update" | "archive" | "restore") => async (req: Request, res: Response) => {
    parse(empty, req.query);
    const { id } = parse(z.strictObject({ id: objectId }), req.params);
    const { version, ...changes } = operation === "update" ? parse(updateInput, req.body) : parse(z.strictObject({ version: z.number().int().min(0) }), req.body);
    const filter = { _id: new ObjectId(id), deletedAt: operation === "restore" ? { $type: "date" as const } : null };
    const before = await openings().findOne(filter);
    if (!before) throw new HttpError(404, "Opening not found");
    const now = new Date(), actor = res.locals.actor._id as ObjectId;
    const updated = await openings().findOneAndUpdate({ ...filter, version }, { $set: {
      ...changes, updatedAt: now, updatedBy: actor,
      ...(operation === "archive" && { deletedAt: now, deletedBy: actor }),
      ...(operation === "restore" && { deletedAt: null, deletedBy: null }),
    }, $inc: { version: 1 } }, { returnDocument: "after" });
    if (!updated) throw new HttpError(409, "Opening changed. Reload before saving.");
    await audit(req, "CAREER_OPENING_" + operation.toUpperCase(), "career", id,
      { title: before.title, status: before.status, archived: Boolean(before.deletedAt) },
      { title: updated.title, status: updated.status, archived: Boolean(updated.deletedAt) });
    res.json(adminView(updated));
  };
  router.patch("/careers/admin/openings/:id", ...auth.requirePermission("career.update"), change("update"));
  router.delete("/careers/admin/openings/:id", ...auth.requirePermission("career.archive"), change("archive"));
  router.post("/careers/admin/openings/:id/restore", ...auth.requirePermission("career.restore"), change("restore"));

  return { router };
}
