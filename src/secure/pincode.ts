import { Router } from "express";
import { z } from "zod";
import { HttpError, parse } from "./http.ts";
import { ip, limit } from "./rate.ts";

export interface PinPlace { pincode: string; city: string; district: string; state: string }
// The directory is another organisation's service: only answers of this shape are used
const words = z.string().max(300).nullish().transform((value) => value ?? undefined).optional();
const postOffice = z.object({ Name: words, Block: words, District: words, State: words, BranchType: words, DeliveryStatus: words });
const answer = z.tuple([z.object({ Status: z.string(), PostOffice: z.array(postOffice).max(1000).nullish() })]).rest(z.unknown());
export type PostOffice = z.infer<typeof postOffice>;

const DIRECTORY = "https://api.postalpincode.in/pincode/";
const known = new Map<string, PinPlace | null>();
const KEEP = 5000;
const offices = new Map<string, { offices: PostOffice[]; until: number }>();
const reading = new Map<string, Promise<PostOffice[]>>();
const OFFICES_KEEP = 1000;
const OFFICES_AGE = 24 * 60 * 60_000;
/** A PIN code without a record can get one */
const NONE_AGE = 10 * 60_000;
const pinSchema = z.strictObject({ pin: z.string().regex(/^[1-9]\d{5}$/, "Enter a 6-digit PIN code") });
const clean = (value: unknown) => typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
const usable = (value: string) => value && !/^(na|n\/a|null|-)$/i.test(value);

async function readOffices(pin: string, fetcher: typeof fetch): Promise<PostOffice[]> {
  const response = await fetcher(DIRECTORY + pin, { redirect: "error", signal: AbortSignal.timeout(5_000) });
  if (!response.ok) throw new Error("PIN directory answered " + response.status);
  const [{ Status, PostOffice }] = answer.parse(await response.json());
  return Status === "Success" ? PostOffice ?? [] : [];
}

/** Every post office of a PIN code, empty when India Post has no record of it. Throws when the directory cannot be reached. One answer is kept for a day and shared by everyone who asks at once. */
export async function postOffices(pin: string): Promise<PostOffice[]> {
  const kept = offices.get(pin);
  if (kept && Date.now() < kept.until) return kept.offices;
  const running = reading.get(pin) ?? readOffices(pin, fetch).then((found) => {
    if (offices.size >= OFFICES_KEEP) offices.delete(offices.keys().next().value ?? pin);
    offices.set(pin, { offices: found, until: Date.now() + (found.length ? OFFICES_AGE : NONE_AGE) });
    return found;
  }).finally(() => { reading.delete(pin); });
  reading.set(pin, running);
  return running;
}

export async function lookupPincode(pin: string, fetcher: typeof fetch = fetch): Promise<PinPlace | null> {
  if (known.has(pin)) return known.get(pin)!;
  const found = await readOffices(pin, fetcher);
  // The block is the town people use ("Noida", not the district "Gautam Buddha Nagar"); the head office decides ties
  const office = found.find(item => item.BranchType === "Head Post Office") ?? found[0];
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
