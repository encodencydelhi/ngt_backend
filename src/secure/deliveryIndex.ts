import { log } from "./log.ts";
import { database } from "./store.ts";

const missions = ["boeDelivery", "ihexDelivery", "phweDelivery", "mbmaDelivery", "ngtfDelivery", "icaDelivery", "annSewaDelivery", "ssbsDelivery", "agDelivery", "bdweDelivery"];
const channels = ["visitorEmail", "visitorWhatsApp", "staffEmail", "staffWhatsApp"];
const jobs = [...missions.flatMap(mission => channels.map(channel => mission + "." + channel)), "clinicEmail", "clinicTeamEmail", "clinicFollowUpEmail"];

/**
 * One index for every message job kept on a saved form (<job>.state). MongoDB allows 64 indexes per collection and the
 * forms collection passed that limit when each mission added one index per channel, which stopped the server at start-up.
 * The workers also run without it, so a database that is already full only logs a warning.
 * MongoDB refuses a changed job list under the same name: give the index a new name when the list changes.
 */
export async function deliveryJobIndex() {
  try {
    await database().collection("ngt_public_intake").createIndex({ "$**": 1 }, {
      name: "delivery_jobs", wildcardProjection: Object.fromEntries(jobs.map(job => [job + ".state", 1])),
    });
  } catch (error) {
    log.warn({ event: "delivery_index_unavailable", code: error && typeof error === "object" && "code" in error ? error.code : undefined });
  }
}
