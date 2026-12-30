// The government's list of states, districts and PIN codes, from pinDirectory.txt (made by scripts/build-pin-directory.ts)
import { readFile } from "node:fs/promises";
import { type PostOffice, postOffices } from "../pincode.ts";
import { nameKey, nearlySame } from "./pinArea.ts";

export interface DirectoryArea { name: string; isTown: boolean }
export interface DirectoryPin {
  pin: string;
  /** The place its main post office is named after. Null when that is the district itself. */
  main: DirectoryArea | null;
  /** Every area its post offices deliver to, the main one first */
  areas: DirectoryArea[];
}
export interface DirectoryDistrict {
  name: string;
  /** Older and shorter names, such as Gurgaon for Gurugram */
  also: string[];
  /** One line of the file for each PIN code */
  lines: string[];
}
export interface DirectoryState { name: string; districts: DirectoryDistrict[] }

const PIN_LENGTH = 6;
let reading: Promise<{ states: DirectoryState[]; byPin: Map<string, { state: DirectoryState; district: DirectoryDistrict; line: string }[]> }> | undefined;

function parsed(text: string) {
  const states: DirectoryState[] = [];
  const byPin = new Map<string, { state: DirectoryState; district: DirectoryDistrict; line: string }[]>();
  for (const line of text.split("\n")) {
    const state = states.at(-1), district = state?.districts.at(-1);
    if (line.startsWith("=")) states.push({ name: line.slice(1), districts: [] });
    else if (line.startsWith("-") && state) {
      const [name, ...also] = line.slice(1).split("|");
      state.districts.push({ name, also, lines: [] });
    } else if (/^\d/.test(line) && state && district) {
      const pin = line.slice(0, PIN_LENGTH);
      district.lines.push(line);
      byPin.set(pin, [...(byPin.get(pin) ?? []), { state, district, line }]);
    }
  }
  return { states, byPin };
}

/** Read at the first use and kept: it changes only with a new version of the website */
const directory = () => reading ??= readFile(new URL("./pinDirectory.txt", import.meta.url), "utf8").then(parsed)
  .catch((error: unknown) => { reading = undefined; throw error; });

export function pinOf(line: string): DirectoryPin {
  const [first = "", ...others] = line.slice(PIN_LENGTH + 1).split("|");
  const areas = (first ? [first, ...others] : others).map((name) => name.endsWith("*") ? { name: name.slice(0, -1), isTown: true } : { name, isTown: false });
  return { pin: line.slice(0, PIN_LENGTH), main: first ? areas[0] : null, areas };
}

const isCalled = (name: string) => (item: { name: string }) => nameKey(item.name) === nameKey(name);
export const directoryStates = async () => (await directory()).states;
export const findState = async (name: string) => (await directory()).states.find(isCalled(name));
export const findDistrict = (state: DirectoryState, name: string) => state.districts.find(isCalled(name));

export type AreasWanted = "none" | "main" | "all";
export interface WantedArea { name: string; isTown: boolean; pincodes: string[] }

/** The towns and areas of a district that a choice stands for, each once with all its PIN codes. "main" is one area for each PIN code, and every town. */
export function areasIn(district: DirectoryDistrict, { towns, areas, pins }: { towns: boolean; areas: AreasWanted; pins?: string[] }): WantedArea[] {
  const found = new Map<string, WantedArea>();
  for (const line of district.lines) {
    const { pin, main, areas: all } = pinOf(line);
    if (pins && !pins.includes(pin)) continue;
    for (const area of all) {
      if (areas !== "all" && !(area.isTown ? towns || areas === "main" : areas === "main" && area === main)) continue;
      const known = found.get(nameKey(area.name));
      if (!known) found.set(nameKey(area.name), { ...area, pincodes: [pin] });
      else { known.isTown ||= area.isTown; known.pincodes.push(pin); }
    }
  }
  return [...found.values()];
}

export interface FoundPlace { kind: "state" | "district" | "town" | "area"; name: string; state: string; district?: string; pins?: string[] }

/** States, districts, towns and areas by name. The start of a name comes before its middle, larger places before smaller ones, and one wrong letter is allowed. */
export async function searchDirectory(text: string, max: number): Promise<FoundPlace[]> {
  const wanted = nameKey(text);
  if (wanted.length < 2) return [];
  const { states, byPin } = await directory();
  const fits = (name: string) => {
    const key = nameKey(name);
    return key === wanted ? 0 : key.startsWith(wanted) ? 1 : nearlySame(key, wanted) ? 2 : key.includes(wanted) ? 3 : -1;
  };
  const best = (names: string[]) => Math.min(...names.map(fits).map((fit) => fit < 0 ? 9 : fit));
  const found: { rank: number; place: FoundPlace }[] = [];
  const add = (fit: number, size: number, place: FoundPlace) => { if (fit < 9) found.push({ rank: fit * 10 + size, place }); };
  if (/^\d{3,6}$/.test(wanted)) {
    for (const [pin, at] of byPin) if (pin.startsWith(wanted)) for (const { state, district } of at) add(0, 0, { kind: "district", name: district.name, state: state.name, district: district.name, pins: [pin] });
  } else for (const state of states) {
    add(best([state.name]), 0, { kind: "state", name: state.name, state: state.name });
    for (const district of state.districts) {
      add(best([district.name, ...district.also]), 1, { kind: "district", name: district.name, state: state.name, district: district.name });
      const areas = new Map<string, FoundPlace & { pins: string[] }>();
      for (const line of district.lines) {
        // Most lines have no such name: they are passed over before their names are read one by one
        if (!nameKey(line).includes(wanted.slice(0, 3))) continue;
        const { pin, areas: here } = pinOf(line);
        for (const { name, isTown } of here) {
          if (fits(name) < 0) continue;
          const known = areas.get(nameKey(name)) ?? { kind: "area", name, state: state.name, district: district.name, pins: [] };
          if (isTown) known.kind = "town";
          known.pins.push(pin);
          areas.set(nameKey(name), known);
        }
      }
      for (const area of areas.values()) add(best([area.name]), area.kind === "town" ? 2 : 3, area);
    }
  }
  return found.sort((a, b) => a.rank - b.rank || a.place.name.localeCompare(b.place.name) || a.place.state.localeCompare(b.place.state)).slice(0, max).map(({ place }) => place);
}

/** The post offices of a PIN code. State, district and areas have the names of the directory, so that a PIN code and a whole district make the same places. India Post adds the town, and offices that do not deliver. */
export async function officesOf(pin: string): Promise<PostOffice[]> {
  const known = (await directory()).byPin.get(pin) ?? [];
  let asked: PostOffice[] = [];
  try {
    asked = await postOffices(pin);
  } catch (error) {
    if (!known.length) throw error;
  }
  if (!known.length) return asked;
  const here = known.map(({ state, district, line }) => ({ state, district, areas: pinOf(line).areas }));
  /** The town of an office, or the district when India Post names the district itself, also under an older name */
  const townOf = ({ Block, District = "" }: PostOffice, { name, also }: DirectoryDistrict) =>
    Block && [District, name, ...also].some((other) => nearlySame(Block, other)) ? name : Block;
  const usual = asked.map((office) => townOf(office, here[0].district)).find((town) => town && nameKey(town).length > 2);
  const same = (name: string | undefined, area: DirectoryArea) => nameKey(name ?? "") === nameKey(area.name);
  const listed = here.flatMap(({ state, district, areas }) => (areas.length ? areas : [{ name: district.name, isTown: false }]).map((area): PostOffice => {
    const office = asked.find(({ Name }) => same(Name, area));
    return { Name: area.name, State: state.name, District: district.name, Block: office ? townOf(office, district) : usual, DeliveryStatus: "Delivery" };
  }));
  const others = asked.filter(({ Name }) => !here.some(({ district, areas }) => [...areas, ...district.also.map((name) => ({ name, isTown: false }))].some((area) => same(Name, area)))).map((office): PostOffice => {
    const { state, district } = here.find(({ district }) => [district.name, ...district.also].some((name) => nearlySame(name, office.District ?? ""))) ?? here[0];
    return { ...office, State: state.name, District: district.name, Block: townOf(office, district), DeliveryStatus: "Non-Delivery" };
  });
  return [...listed, ...others];
}
