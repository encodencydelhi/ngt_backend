import content from "./clinicContent.json" with { type: "json" };

export const CLINIC_PAGE_KEY = "vaidhyashalaClinic";

const title = "Vaidhyashala Clinic";
const path = "/activities/missions/vaidhyashala-clinic";
const names = {
  hero: "Hero banner",
  quick: "Quick actions",
  about: "About the clinic",
  services: "Ayurveda & Panchakarma",
  panchakarma: "Panchakarma",
  freeTreatment: "Free treatment",
  sustainability: "No Profit–No Loss model",
  pathways: "Care pathways",
  journey: "Care journey",
  quality: "Privacy & responsible care",
  ourMission: "Namo Gange Trust association",
  supportClinic: "Support the clinic",
  contactClinic: "Appointments & information",
  faqs: "Frequently asked questions",
  join: "Final call to action",
};

function field(key) {
  if (key.endsWith("Action")) return { key, options: ["appointment", "free", "enquiry", "donate"] };
  if (/image$/i.test(key)) return { key };
  return { key, max: /description|highlights/i.test(key) ? 1000 : 200, required: ["heading", "title", "description"].includes(key) };
}

export const CLINIC_PAGE_DEFAULT = {
  title, path,
  seo: content.seo,
  sections: Object.fromEntries(Object.entries(content.sections).map(([key, section]) => [key, { isActive: true, ...section }])),
  definition: {
    key: CLINIC_PAGE_KEY, title, path,
    sections: Object.entries(content.sections).map(([key, { items, ...values }]) => ({
      key, name: names[key], fields: Object.keys(values).map(field),
      items: items ? {
        label: key === "faqs" ? "Question & answer" : "Card",
        addLabel: key === "faqs" ? "Add question" : "Add card",
        canAdd: key === "faqs",
        min: key === "faqs" ? 1 : items.length,
        max: key === "faqs" ? 20 : items.length,
        fields: Object.keys(items[0]).map(field),
      } : null,
    })),
  },
};
