import { readFileSync, writeFileSync } from "node:fs";
import { isPlaceName, nameKey, nearlySame } from "../src/secure/seo/pinArea.ts";

/** The names people use, where the directory writes them in another way */
const STATES: Record<string, string> = { "THE DADRA AND NAGAR HAVELI AND DAMAN AND DIU": "Dadra and Nagar Haveli and Daman and Diu" };
const DISTRICTS: Record<string, string> = {
  NICOBARS: "Nicobar", "SOUTH ANDAMANS": "South Andaman", "SPSR NELLORE": "Nellore", VISAKHAPATANAM: "Visakhapatnam", "Y.S.R.": "YSR Kadapa",
  "KAMRUP METRO": "Kamrup Metropolitan", "SOUTH SALMARA MANCACHAR": "South Salmara-Mankachar", "KAIMUR (BHABUA)": "Kaimur", "PASHCHIM CHAMPARAN": "West Champaran", "PURBI CHAMPARAN": "East Champaran",
  "GAURELLA PENDRA MARWAHI": "Gaurela-Pendra-Marwahi", KOREA: "Koriya", CENTRAL: "Central Delhi", EAST: "East Delhi", NORTH: "North Delhi", "NORTH EAST": "North East Delhi", "NORTH WEST": "North West Delhi",
  SOUTH: "South Delhi", "SOUTH WEST": "South West Delhi", "SOUTH EAST": "South East Delhi", WEST: "West Delhi", AHMADABAD: "Ahmedabad", "BANAS KANTHA": "Banaskantha", CHHOTAUDEPUR: "Chhota Udepur", DOHAD: "Dahod",
  KACHCHH: "Kutch", MAHESANA: "Mehsana", "PANCH MAHALS": "Panchmahal", "SABAR KANTHA": "Sabarkantha", "LAHUL AND SPITI": "Lahaul and Spiti", "EAST SINGHBUM": "East Singhbhum", SAHEBGANJ: "Sahibganj",
  "SARAIKELA KHARSAWAN": "Seraikela Kharsawan", BAGALKOTE: "Bagalkot", CHAMARAJANAGARA: "Chamarajanagar", CHIKKABALLAPURA: "Chikkaballapur", "LEH LADAKH": "Leh", "LAKSHADWEEP DISTRICT": "Lakshadweep", "EAST NIMAR": "Khandwa",
  SAIHA: "Siaha", ANUGUL: "Angul", BALESHWAR: "Balasore", JAGATSINGHAPUR: "Jagatsinghpur", JAJAPUR: "Jajpur", KENDUJHAR: "Keonjhar", SONEPUR: "Subarnapur", PONDICHERRY: "Puducherry", "S.A.S NAGAR": "Mohali",
  GANGANAGAR: "Sri Ganganagar", "EAST DISTRICT": "East Sikkim", "NORTH DISTRICT": "North Sikkim", "SOUTH DISTRICT": "South Sikkim", "WEST DISTRICT": "West Sikkim", KANNIYAKUMARI: "Kanyakumari", "THE NILGIRIS": "Nilgiris",
  TIRUPATHUR: "Tirupattur", TUTICORIN: "Thoothukudi", VILLUPURAM: "Viluppuram", JAGITIAL: "Jagtial", JANGOAN: "Jangaon", KHERI: "Lakhimpur Kheri", "KUSHI NAGAR": "Kushinagar", "SANT KABEER NAGAR": "Sant Kabir Nagar",
  "SIDDHARTH NAGAR": "Siddharthnagar", "RUDRA PRAYAG": "Rudraprayag", "UDAM SINGH NAGAR": "Udham Singh Nagar", "UTTAR KASHI": "Uttarkashi", "24 PARAGANAS NORTH": "North 24 Parganas", "24 PARAGANAS SOUTH": "South 24 Parganas",
  COOCHBEHAR: "Cooch Behar", "DINAJPUR DAKSHIN": "Dakshin Dinajpur", "DINAJPUR UTTAR": "Uttar Dinajpur", MALDAH: "Malda", "MEDINIPUR EAST": "Purba Medinipur", "MEDINIPUR WEST": "Paschim Medinipur",
};
/** Other names of a district or its city. Staff can search them, and a post office with such a name is not a place of its own. */
const ALSO: Record<string, string[]> = {
  Gurugram: ["Gurgaon"], Prayagraj: ["Allahabad"], Nuh: ["Mewat"], Mohali: ["SAS Nagar", "Sahibzada Ajit Singh Nagar"], Amroha: ["Jyotiba Phule Nagar"], Bhadohi: ["Sant Ravidas Nagar"], Hathras: ["Mahamaya Nagar"],
  "Shahid Bhagat Singh Nagar": ["Nawanshahr"], "Sri Muktsar Sahib": ["Muktsar"], "Lakhimpur Kheri": ["Kheri"], "Kanpur Nagar": ["Kanpur"], "Udham Singh Nagar": ["US Nagar"],
  "Bengaluru Urban": ["Bengaluru", "Bangalore"], Mysuru: ["Mysore"], Belagavi: ["Belgaum"], Kalaburagi: ["Gulbarga"], Ballari: ["Bellary"], Shivamogga: ["Shimoga"], Tumakuru: ["Tumkur"], Vijayapura: ["Bijapur"], Chikkamagaluru: ["Chikmagalur"],
  "YSR Kadapa": ["Kadapa", "Cuddapah"], Kozhikode: ["Calicut"], Thiruvananthapuram: ["Trivandrum"], Thrissur: ["Trichur"], Palakkad: ["Palghat"], Alappuzha: ["Alleppey"], Kollam: ["Quilon"], Kannur: ["Cannanore"],
  Thoothukudi: ["Tuticorin"], Tiruchirappalli: ["Trichy"], Vadodara: ["Baroda"], Kutch: ["Kachchh"], Khandwa: ["East Nimar"], Khargone: ["West Nimar"], Hoshangabad: ["Narmadapuram"],
  Ahmednagar: ["Ahilyanagar"], Osmanabad: ["Dharashiv"], Hazaribagh: ["Hazaribag"], Rupnagar: ["Ropar"], Kabirdham: ["Kawardha"],
};

type Row = Record<string, string>;
function readCsv(path: string, encoding: BufferEncoding): Row[] {
  const lines: string[][] = [[]];
  for (const [, quoted, plain, end] of readFileSync(path, encoding).matchAll(/(?:"((?:[^"]|"")*)"|([^",\r\n]*))(,|\r?\n|$)/g)) {
    lines.at(-1)?.push(quoted?.replaceAll('""', '"') ?? plain ?? "");
    if (end !== ",") lines.push([]);
  }
  const [head, ...rows] = lines.filter((line) => line.length > 1);
  return rows.map((row) => Object.fromEntries(head.map((name, index) => [name.toLowerCase(), row[index] ?? ""])));
}

const SMALL = new Set(["and", "of", "the", "ka", "ki", "ke"]);
const plain = (value: string) => value.replace(/\([^)]*\)?/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/([A-Z]{2,})([A-Z][a-z])/g, "$1 $2").replace(/\s+/g, " ").replace(/^[\s.,*-]+|[\s.,*-]+$/g, "");
const inWords = (value: string) => value.toLowerCase().replace(/[\p{L}\p{M}\p{N}'’]+/gu, (word, at: number) => at && SMALL.has(word) ? word : word[0].toUpperCase() + word.slice(1));
/** Capitals only become a name; "AP Sabha" and "DLF Phase 2" keep theirs */
const cased = (value: string) => /[a-z]/.test(value) ? value.replace(/\p{L}{5,}/gu, (word) => word === word.toUpperCase() ? inWords(word) : word) : inWords(value);
const stateName = (value: string) => STATES[value.toUpperCase()] ?? inWords(plain(value));
const districtName = (value: string) => DISTRICTS[value.trim().toUpperCase()] ?? inWords(plain(value));
/** Offices of the post itself, not named after a place */
const NO_AREA = /\b(?:nodal delivery|speed post|business post|sorting)\b/i;
/** "Sector 22 Chandigarh" is Sector 22 when it is in Chandigarh; "Moti Daman" keeps its name */
function without(name: string, around: string[]) {
  const end = around.find((place) => name.toLowerCase().endsWith(" " + place.toLowerCase()));
  const short = end ? name.slice(0, -end.length).trim() : name;
  return /\d|\S\s+\S/.test(short) ? short : name;
}
/** "Mayapur SO Haridwar" and "Lucknow G.P.O." without what the post office adds */
function officeName(value: string) {
  const name = plain(value.replace(/\s+/g, " ").trim().replace(/(\S)\s+(?:[BSH]\.?\s?O|P\.?\s?O|G\.?\s?P\.?\s?O)\.?(?=\s|$).*$/i, "$1"));
  return cased(name).replace(/^NDC\s+/i, "").replace(/\bSec(?:tor)?\.?\s*-?\s*0*(\d+)/gi, "Sector $1").replace(/^Sector (\d+)(?=[A-Z])/, "Sector $1 ");
}

const [, , newest, date, older] = process.argv;
if (!newest || !/^\d{4}-\d{2}(-\d{2})?$/.test(date ?? "")) throw new Error("Give the CSV file and the date of its data, such as 2025-10.");

const taluks = new Map<string, string[]>();
for (const { pincode, taluk } of older ? readCsv(older, "latin1") : []) {
  const name = plain(taluk);
  if (nameKey(name).length > 2 && !/^null$/i.test(name)) taluks.set(pincode, [...new Set([...(taluks.get(pincode) ?? []), name])]);
}

interface Office { name: string; type: string; delivers: boolean }
const states = new Map<string, Map<string, Map<string, Office[]>>>();
const unused = new Set(Object.keys(DISTRICTS));
for (const { statename, district, pincode, officename, officetype, delivery } of readCsv(newest, "utf8")) {
  unused.delete(district.trim().toUpperCase());
  const state = stateName(statename), at = districtName(district), name = without(officeName(officename), [at, ...(ALSO[at] ?? []), state]);
  // PIN codes start with 1 to 8; 9 is the army and a test office
  if (!/^[1-8]\d{5}$/.test(pincode) || !isPlaceName(state) || !isPlaceName(at)) continue;
  const pins = states.get(state) ?? new Map<string, Map<string, Office[]>>();
  const offices = pins.get(at) ?? new Map<string, Office[]>();
  offices.set(pincode, [...(offices.get(pincode) ?? []), { name, type: officetype, delivers: delivery === "Delivery" }]);
  states.set(state, pins.set(at, offices));
}

const RANK = ["HO", "PO", "BO"];
const byName = <T>(entries: Iterable<[string, T]>) => [...entries].sort(([a], [b]) => a.localeCompare(b));
const lines = [
  "# States, districts and PIN codes of India. Made by scripts/build-pin-directory.ts, do not edit by hand.",
  `# Source: All India Pincode Directory, Department of Posts, Government of India, data.gov.in (${date}), Government Open Data License - India.`,
  "# =State, -District|other names, PIN code and its areas: the main one first (empty when that is the district itself), * marks a town.",
];
const counts = { districts: 0, pins: 0, areas: 0, towns: 0 };
for (const [state, districts] of byName(states)) {
  lines.push("=" + state);
  for (const [district, pins] of byName(districts)) {
    const also = ALSO[district] ?? [];
    lines.push("-" + [district, ...also].join("|"));
    counts.districts += 1;
    const itself = (name: string) => [state, district, ...also].some((other) => nameKey(other) === nameKey(name)) || nearlySame(name, district) || NO_AREA.test(name);
    const covers = new Map<string, number>();
    for (const pin of pins.keys()) for (const key of new Set((taluks.get(pin) ?? []).map(nameKey))) covers.set(key, (covers.get(key) ?? 0) + 1);
    for (const [pin, offices] of byName(pins)) {
      const sorted = [...offices].sort((a, b) => Number(b.delivers) - Number(a.delivers) || RANK.indexOf(a.type) - RANK.indexOf(b.type));
      const isTown = ({ name, type }: Office) => type !== "BO" && !nameKey(name).startsWith(nameKey(district)) && (taluks.get(pin) ?? []).some((taluk) => nearlySame(taluk, name) && (type === "HO" || (covers.get(nameKey(taluk)) ?? 0) > 1));
      const [main] = sorted;
      const names = new Map<string, string>();
      for (const office of sorted) {
        if ((!office.delivers && office !== main) || !isPlaceName(office.name) || nameKey(office.name).length < 3 || itself(office.name) || names.has(nameKey(office.name))) continue;
        names.set(nameKey(office.name), office.name + (isTown(office) ? "*" : ""));
      }
      const first = itself(main.name) || !names.has(nameKey(main.name)) ? [""] : [];
      lines.push((pin + " " + [...first, ...names.values()].join("|")).trimEnd());
      counts.pins += 1;
      counts.areas += names.size;
      counts.towns += [...names.values()].filter((name) => name.endsWith("*")).length;
    }
  }
}
writeFileSync(new URL("../src/secure/seo/pinDirectory.txt", import.meta.url), lines.join("\n") + "\n");
if (unused.size) throw new Error(`The data has no district ${[...unused].join(", ")}. Correct the names in this script.`);
process.stdout.write(JSON.stringify({ states: states.size, ...counts }) + "\n");
