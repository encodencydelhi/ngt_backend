import type { Config } from "./env.ts";

export type TeamInboxKey = Extract<keyof Config, `${string}_TEAM_EMAIL` | `${string}_STAFF_EMAIL`>;

/**
 * The mailbox that gets one form's team alerts: its own box in Admin → Settings → Keys & integrations → Team inboxes,
 * or the default form inbox when that box is empty. Never another team's mailbox.
 */
export const teamInbox = (config: Config, key: TeamInboxKey) => config[key] ?? config.FORM_NOTIFY_EMAIL;

type PhoneKey<Key> = Key extends `${infer Team}_EMAIL` ? `${Team}_WHATSAPP` : never;
/** Every team mailbox has a WhatsApp number beside it: CSR_TEAM_EMAIL and CSR_TEAM_WHATSAPP */
export const teamPhoneKey = (key: TeamInboxKey) => key.replace(/EMAIL$/, "WHATSAPP") as PhoneKey<TeamInboxKey>;

/**
 * The WhatsApp numbers that get one form's team alerts: its own number in Admin → Settings → Keys & integrations, or the
 * default team numbers when that box is empty. Never another team's number.
 */
export function teamNumbers(config: Config, key: TeamInboxKey): string[] {
  const own = config[teamPhoneKey(key)];
  // The same mobile can be listed twice, with and without +91
  return own ? [own] : [...new Map(config.ADMIN_WHATSAPP_NUMBERS.map(number => [number.slice(-10), number])).values()];
}

/** Sends one alert to each of the team's numbers. True when at least one got it, so a retry never repeats a delivered alert. */
export async function toTeamNumbers(config: Config, key: TeamInboxKey, send: (number: string, index: number) => Promise<boolean>) {
  const results = await Promise.all(teamNumbers(config, key).map((number, index) => send(number, index)));
  return results.some(Boolean);
}
