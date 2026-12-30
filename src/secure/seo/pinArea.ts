import type { PostOffice } from "../pincode.ts";

export const LEVELS = ["country", "state", "district", "city", "locality"] as const;
export type Level = (typeof LEVELS)[number];
export interface AreaStep { level: Level; name: string }
export interface PinArea {
  pincode: string;
  city: string;
  cities: string[];
  chain: AreaStep[];
  localities: { name: string; suggested: boolean }[];
}

const CURRENT_NAMES: Record<string, string> = {
  Chattisgarh: "Chhattisgarh", Orissa: "Odisha", Pondicherry: "Puducherry", Uttaranchal: "Uttarakhand", "Jammu & Kashmir": "Jammu and Kashmir", "Andaman & Nicobar": "Andaman and Nicobar Islands", "Andaman & Nicobar Islands": "Andaman and Nicobar Islands",
};
const CITY_STATE = "delhi";

const clean = (value: unknown) => (typeof value === "string" ? value : "").replace(/\([^)]*\)?/g, " ").replace(/\s+/g, " ").trim().replace(/[\s.,-]+$/, "");
/** The same for every way of writing one name: "Modi Nagar" and "Modinagar (Ghaziabad)" are one place */
export const nameKey = (name: string) => clean(name).normalize("NFKD").toLowerCase().replace(/[^a-z0-9]/g, "");
/** Letters, numbers and what is usual between them, with something to tell it apart from other names */
export const isPlaceName = (name: string) => name.length <= 60 && /^[\p{L}\p{M}\p{N} .,'’&/()-]+$/u.test(name) && nameKey(name).length >= 2;
const usable = (name: string) => isPlaceName(name) && nameKey(name).length >= 3 && !/^(null|n\/a)$/i.test(name);
const named = (value: unknown) => {
  const name = clean(value);
  return usable(name) ? CURRENT_NAMES[name] ?? name : "";
};

/** One letter added, left out or swapped with its neighbour: how the directory misspells a long name */
export function nearlySame(first: string, second: string): boolean {
  const [a, b] = [nameKey(first), nameKey(second)].sort((x, y) => x.length - y.length);
  if (a === b) return true;
  if (a.length < 6 || b.length - a.length > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  if (b.length > a.length) return a.slice(i) === b.slice(i + 1);
  return a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2);
}

/** Names from the most to the least frequent, each once */
function byFrequency(names: string[]): string[] {
  const counts = new Map<string, { name: string; count: number }>();
  for (const name of names) {
    if (!name) continue;
    const entry = counts.get(nameKey(name)) ?? { name, count: 0 };
    entry.count++;
    counts.set(nameKey(name), entry);
  }
  return [...counts.values()].sort((a, b) => b.count - a.count).map(({ name }) => name);
}

/** Null when the directory has no usable place for the PIN code, or when `chosenCity` is not one of its names. */
export function pinArea(pincode: string, offices: PostOffice[], chosenCity?: string): PinArea | null {
  const state = byFrequency(offices.map((office) => named(office.State)))[0];
  if (!state) return null;
  const inState = offices.filter((office) => nameKey(named(office.State)) === nameKey(state));
  const district = byFrequency(inState.map((office) => named(office.District)))[0];
  if (!district) return null;

  const inDistrict = inState.filter((office) => nameKey(named(office.District)) === nameKey(district));
  const oneCity = nameKey(state) === CITY_STATE;
  const blocks = oneCity ? [] : byFrequency(inDistrict.map((office) => named(office.Block)));
  const cities = [district, ...blocks.filter((block) => nameKey(block) !== nameKey(district))];
  // A PIN code whose offices name the district itself is in the district's own city
  const usual = !blocks.length || blocks.some((block) => nearlySame(block, district)) ? district : blocks[0];
  const city = chosenCity === undefined ? usual : cities.find((name) => nameKey(name) === nameKey(chosenCity));
  if (!city) return null;

  const chain: AreaStep[] = [];
  for (const step of [{ level: "country", name: "India" }, { level: "state", name: state }, { level: "district", name: district }, { level: "city", name: city }] satisfies AreaStep[]) {
    if (!chain.some(({ name }) => nameKey(name) === nameKey(step.name))) chain.push(step);
  }
  const localities = new Map<string, { name: string; suggested: boolean }>();
  for (const office of inDistrict) {
    const name = named(office.Name);
    const key = nameKey(name);
    if (!name || chain.some((step) => nameKey(step.name) === key)) continue;
    const suggested = office.DeliveryStatus === "Delivery" && !chain.some((step) => nearlySame(step.name, name));
    localities.set(key, { name: localities.get(key)?.name ?? name, suggested: suggested || Boolean(localities.get(key)?.suggested) });
  }
  return { pincode, city, cities, chain, localities: [...localities.values()].sort((a, b) => Number(b.suggested) - Number(a.suggested) || a.name.localeCompare(b.name)) };
}
