// Location pages for a whole state, a district or all its PIN codes, made in one job
import { HttpError } from "../http.ts";
import { nameKey } from "./pinArea.ts";
import { areasIn, type AreasWanted, type DirectoryDistrict, type DirectoryState, findDistrict, findState, type WantedArea } from "./pinDirectory.ts";
import { type MadePlaces, type Place, places, visitAreas, visitPlace } from "./places.ts";
import { createTopicPages, type Subject } from "./topicPages.ts";

/** One run makes at most this many pages */
export const RUN_PAGES_MAX = 20_000;
/** Pages about topics that are written together */
const BATCH = 1000;

export interface AreaRequest {
  state: string;
  /** Without them: every district of the state */
  districts?: string[];
  /** Only for one district. Without them: all its PIN codes */
  pins?: string[];
  levels: ("state" | "district" | "town")[];
  areas: AreasWanted;
}
interface DistrictPlan { district: DirectoryDistrict; areas: WantedArea[]; pins: string[] }
export interface AreaPlan { state: DirectoryState; ofState: boolean; ofDistricts: boolean; districts: DistrictPlan[]; places: number }

/** Where a state and its only district are one place, such as Chandigarh */
const isState = (state: DirectoryState, { name }: DirectoryDistrict) => nameKey(name) === nameKey(state.name);

/** What a choice stands for in the directory. Changes nothing. */
export async function planAreas({ state: name, districts: names, pins, levels, areas }: AreaRequest): Promise<AreaPlan> {
  const state = await findState(name);
  if (!state) throw new HttpError(404, "This state is not in the directory.");
  const chosen = names ? names.map((name) => findDistrict(state, name)) : state.districts;
  if (pins && chosen.length !== 1) throw new HttpError(400, "Choose one district to choose its PIN codes.");
  const districts = chosen.map((district): DistrictPlan => {
    if (!district) throw new HttpError(404, `${state.name} has no such district in the directory.`);
    const own = district.lines.map((line) => line.slice(0, 6));
    if (pins?.some((pin) => !own.includes(pin))) throw new HttpError(400, `${district.name} does not have one of these PIN codes.`);
    return { district, areas: areasIn(district, { towns: levels.includes("town"), areas, pins }), pins: pins ?? own };
  });
  const ofState = levels.includes("state"), ofDistricts = levels.includes("district");
  const count = districts.reduce((sum, { district, areas }) => sum + areas.length + Number(ofDistricts && !(ofState && isState(state, district))), Number(ofState));
  return { state, ofState, ofDistricts, districts, places: count };
}

export interface AreaProgress { total: number; done: number; places: number; created: number; existing: number; missing: number; at: string }

/** Makes the places and their pages, one district after the other. A run that stopped halfway goes on where it was when it is started again: nothing is made twice. */
export async function makeAreaPages(plan: AreaPlan, home: boolean, subjects: Subject[], progress: (state: AreaProgress) => Promise<void>): Promise<AreaProgress> {
  const { state, ofState, ofDistricts, districts } = plan;
  const each = subjects.length + Number(home);
  const done: AreaProgress = { total: plan.places * each, done: 0, places: 0, created: 0, existing: 0, missing: 0, at: state.name };
  await progress(done);
  const one = async (level: "country" | "state" | "district", name: string, parent: Place | null, isPicked: boolean, pincode?: string) => {
    const made: MadePlaces = { created: [], existing: [], picked: [] };
    const place = await visitPlace({ level, name }, parent, { isPicked, home, open: [], pincode }, made);
    return { place, picked: made.picked, created: home ? made.created.filter(({ published }) => published).length : 0 };
  };
  /** The places are there; now what the pages are about */
  const withTopics = async (picked: string[], wanted: number, homes: number) => {
    done.places += picked.length;
    done.created += homes;
    done.existing += home ? picked.length - homes : 0;
    done.missing += (wanted - picked.length) * each;
    done.done += (wanted - picked.length) * each + (home ? picked.length : 0);
    await progress(done);
    const size = Math.max(1, Math.floor(BATCH / Math.max(1, subjects.length)));
    for (let start = 0; subjects.length && start < picked.length; start += size) {
      const at = picked.slice(start, start + size).map((_id) => ({ _id }));
      const { created, existing, missing } = await createTopicPages(at, subjects);
      done.created += created;
      done.existing += existing;
      done.missing += missing;
      done.done += at.length * subjects.length;
      await progress(done);
    }
  };

  const country = await one("country", "India", null, false);
  const top = await one("state", state.name, country.place, ofState);
  await withTopics(top.picked, Number(ofState), top.created);
  for (const { district, areas, pins } of districts) {
    done.at = district.name;
    const same = isState(state, district);
    const asDistrict = ofDistricts && !(same && ofState);
    const around = same ? (asDistrict ? await one("state", state.name, country.place, true) : top) : await one("district", district.name, top.place, asDistrict, pins[0]);
    if (!same && pins.some((pin) => !around.place.pincodes.includes(pin))) await places().updateOne({ _id: around.place._id }, { $addToSet: { pincodes: { $each: pins } } });
    const inside = areas.length ? await visitAreas(areas.map(({ name, isTown, pincodes }) => ({ level: isTown ? "city" : "locality", name, pincodes })), around.place, home) : { picked: [], created: 0 };
    const picked = [...new Set([...(asDistrict ? around.picked : []), ...inside.picked])];
    await withTopics(picked, areas.length + Number(asDistrict), (asDistrict ? around.created : 0) + inside.created);
  }
  return done;
}
