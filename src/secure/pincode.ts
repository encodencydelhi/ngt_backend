// PIN code → city for the "City or PIN code" fields of the public forms (Ayush Mitra first).
// India Post's public directory answers; each PIN is asked once and the answer kept in memory, so typing in a form
// never reaches the directory more than once per PIN, and a slow directory never holds a request for long.
import { Router } from "express";
import { z } from "zod";
import { HttpError, parse } from "./http.ts";
import { ip, limit } from "./rate.ts";

export interface PinPlace { pincode: string; city: string; district: string; state: string }
interface PostOffice { Name?: string; Block?: string; District?: string; State?: string; BranchType?: string }

const DIRECTORY = "https://api.postalpincode.in/pincode/";
const known = new Map<string, PinPlace | null>();
const KEEP = 5000;
const pinSchema = z.strictObject({ pin: z.string().regex(/^[1-9]\d{5}$/, "Enter a 6-digit PIN code") });
const clean = (value: unknown) => typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
const usable = (value: string) => value && !/^(na|n\/a|null|-)$/i.test(value);

/** The place for a PIN code, null when India Post has no record of it. Throws when the directory cannot be reached. */
export async function lookupPincode(pin: string, fetcher: typeof fetch = fetch): Promise<PinPlace | null> {
  if (known.has(pin)) return known.get(pin)!;
  const response = await fetcher(DIRECTORY + pin, { redirect: "error", signal: AbortSignal.timeout(5_000) });
  if (!response.ok) throw new Error("PIN directory answered " + response.status);
  const body = await response.json() as Array<{ Status?: string; PostOffice?: PostOffice[] | null }>;
  const offices = Array.isArray(body) && body[0]?.Status === "Success" && Array.isArray(body[0].PostOffice) ? body[0].PostOffice : [];
  // The block is the town people use ("Noida", not the district "Gautam Buddha Nagar"); the head office decides ties
  const office = offices.find(item => item.BranchType === "Head Post Office") ?? offices[0];
  const place = office && usable(clean(office.State)) ? {
    pincode: pin,
    city: [clean(office.Block), clean(office.District)].find(usable) ?? "",
    district: clean(office.District),
    state: clean(office.State),
  } : null;
  if (place && !place.city) place.city = place.district;
  if (known.size >= KEEP) known.delete(known.keys().next().value!);
  known.set(pin, place);
  return place;
}

export function createPincode() {
  const router = Router();
  router.get("/pincode/:pin", async (req, res) => {
    const { pin } = parse(pinSchema, req.params);
    await limit(req, "pincode-ip", ip(req), 60, 15 * 60_000);
    let place: PinPlace | null;
    try {
      place = await lookupPincode(pin);
    } catch {
      throw new HttpError(503, "PIN code lookup is not available right now. Please type your city.");
    }
    if (!place) throw new HttpError(404, "PIN code not found. Please check it or type your city.");
    res.set("Cache-Control", "public, max-age=86400");
    res.json({ success: true, data: place });
  });
  return router;
}
