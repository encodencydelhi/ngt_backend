// The ICOA and AcharyaJi messages state the registration fee. Emails fill in the amount. The approved WhatsApp wording has
// the usual fee typed in, so while another fee is charged such a message is not sent (messageTemplates/delivery.ts)
// until staff use {{amount}} in its text and a Superadmin approves it in Message Templates.
import ajoCopy from "./ajoMessageCopy.json" with { type: "json" };
import { ajoFeePaise } from "./ajoIntake.ts";
import { formatInr } from "./emailTemplates.ts";
import type { Config } from "./env.ts";
import type { FormKey } from "./formSettings.ts";
import icoaCopy from "./icoaMessageCopy.json" with { type: "json" };
import { icoaFeePaise } from "./icoaIntake.ts";
import { feeWordingReady } from "./messageTemplates/delivery.ts";
import { deliveryOverride } from "./messageTemplates/store.ts";

type Copy = Record<string, { visitorWhatsApp?: string; staffWhatsApp?: string }>;
const COPY: Partial<Record<FormKey, { prefix: string; copy: Copy; feePaise: number }>> = {
  icoaMembership: { prefix: "icoa", copy: icoaCopy, feePaise: icoaFeePaise },
  ajoProvider: { prefix: "ajo", copy: ajoCopy, feePaise: ajoFeePaise },
};

/** The WhatsApp messages of a form that wait for an approved text because they name another fee than the one charged */
export async function pausedFeeMessages(config: Config, form: FormKey, feeRupees: number) {
  const source = COPY[form], paused: string[] = [];
  if (!source || feeRupees * 100 === source.feePaise) return paused;
  const written = formatInr(source.feePaise);
  for (const [code, entry] of Object.entries(source.copy)) {
    for (const [audience, label, text] of [["visitor", "applicant", entry.visitorWhatsApp], ["staff", "team", entry.staffWhatsApp]] as const) {
      if (!text) continue;
      const key = `wa.${source.prefix}.${code.toLowerCase()}.${audience}`, override = await deliveryOverride(key);
      // switched off by staff: not waiting for anything
      if (override?.enabled === false && !override.approvalStatus) continue;
      if (!(await feeWordingReady(config, key, override, text, written))) paused.push(code + " (" + label + ")");
    }
  }
  return paused;
}
