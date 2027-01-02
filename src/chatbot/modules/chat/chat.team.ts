/**
 * The bot knows the Trust's leadership by name: the Trust Bodies the website shows (admin → Trust Bodies, active ones),
 * read at start and every 10 minutes. Until they are read, the Chairman as the About page names him.
 */
import { logger } from "../../utils/logger.ts";
import TrustBody from "../../../models/trustbodies/TrustBodyModel.js";

export type TeamMember = { name: string; role?: string; text?: string };

const oneLine = (value: unknown) =>
  String(value ?? "")
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

let leaders: TeamMember[] = [{ name: "Vijay Sharma", role: "Chairman, Namo Gange Trust" }];
let refreshTimer: NodeJS.Timeout | undefined;

/** The leadership, as the website shows it now */
export const teamLeaders = () => leaders;

/** Reads the Trust Bodies again (every 10 minutes) */
export const refreshTeam = async () => {
  try {
    const rows = (await (TrustBody as any)
      .find({ status: "Active" })
      .select("name designation description")
      .limit(40)
      .lean()) as { name?: string; designation?: string; description?: string }[];
    const found = rows
      .filter((m) => oneLine(m.name))
      .map((m) => ({ name: oneLine(m.name), role: oneLine(m.designation) || undefined, text: oneLine(m.description).slice(0, 300) || undefined }));
    if (found.length) leaders = found;
  } catch (error) {
    logger.warn(`Chatbot: couldn't read the Trust Bodies, keeping the last list (${(error as Error).message})`);
  }
};

export const startTeamRefresh = () => {
  void refreshTeam();
  if (refreshTimer) return;
  refreshTimer = setInterval(() => void refreshTeam(), 10 * 60_000);
  refreshTimer.unref();
};
