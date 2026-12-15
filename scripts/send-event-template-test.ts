import "dotenv/config";
import { z } from "zod";
import { loadConfig } from "../src/secure/env.ts";
import { isEventMessageId, sampleEventMessage, type EventMessageId } from "../src/secure/eventMessages.ts";
import { sendLetter } from "../src/secure/mail.ts";

async function main() {
  const [address, ...ids] = process.argv.slice(2);
  if (!z.email().safeParse(address).success || !ids.length || !ids.every(isEventMessageId)) {
    console.error("Usage: node scripts/send-event-template-test.ts <recipient> <template-id> [...]");
    process.exitCode = 1;
    return;
  }
  const config = loadConfig();
  for (const id of new Set(ids as EventMessageId[])) {
    const { letter } = sampleEventMessage(id);
    try {
      await sendLetter(config, address, {
        ...letter, subject: "[TEST] " + letter.subject,
        spec: { ...letter.spec, eyebrow: "Template test", note: "This sample message is for QA. No live registration, payment, result or booking is associated with it." },
      });
      console.info(id + " accepted by SMTP");
    } catch (error) {
      const cause = error instanceof Error ? error as Error & { code?: string; responseCode?: number; status?: number } : {};
      console.error(id + " delivery failed", {
        ...("code" in cause && { code: cause.code }),
        ...("responseCode" in cause && { responseCode: cause.responseCode }),
        ...("status" in cause && { status: cause.status }),
      });
      process.exitCode = 1;
      break;
    }
  }
}

await main();
