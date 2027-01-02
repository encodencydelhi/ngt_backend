/* A line in the admin's bell (src/secure/notifications.ts), for those whose role covers the chatbot. Never throws. */
import { pushNotification } from "../../secure/notifications.ts";

export async function notifyAdmins(input: {
  type: string;
  title: string;
  message?: string;
  link?: string;
  team?: string;
  actionRequired?: boolean;
}): Promise<void> {
  await pushNotification({
    type: "ENQUIRY",
    title: input.title.slice(0, 200),
    message: (input.message ?? "").replace(/\s+/g, " ").trim().slice(0, 600),
    link: input.link || "/chatbot/inbox",
    team: input.team || "Chatbot",
    permission: "chatbot.read",
  });
}
