import { applyEmail } from "./messageTemplates/render.ts";
import type { Delivery } from "./messageTemplates/delivery.ts";
// One layout for every NGT email and downloadable receipt (design: visitor_preview.html / team_preview.html).
// Tables, inline styles and expanded font properties only, so Outlook (Word engine), Gmail, Apple Mail and
// Yahoo render it the same. Every dynamic value passes through esc().
import { readFileSync } from "node:fs";

export type Field = [label: string, value: string | number | undefined | null];
export interface EmailSection { title: string; rows: Field[][]; long?: Field[] }
export interface EmailButton { label: string; href: string; tone?: "primary" | "outline" }
export interface EmailSpec {
  formattedIntro?: string[];
  formattedNote?: string;
  title: string;
  preheader: string;
  department: string;
  eyebrow: string;
  headline: string;
  headlineAccent: string;
  greeting: string;
  intro: string[];
  reference: { label: string; value: string; note?: string; fields?: Field[][]; /** one-time code: monospace, selected whole on one tap */ copyable?: boolean };
  sections?: EmailSection[];
  next?: { title: string; text: string };
  buttons?: EmailButton[];
  note?: string;
  signoff?: string;
  heroImageUrl?: string;
  // Theme — every colour, background and border is editable from the admin message-templates page.
  // Values fall back to the NGT brand defaults when not set.
  accentColor?: string;        // rust brand colour for borders, buttons, accents
  bgColor?: string;            // outer page background
  cardBg?: string;             // white/cream card background
  heroBg?: string;             // hero banner background
  footerBg?: string;           // footer background
  borderColor?: string;        // light divider borders
  accentBorderColor?: string;  // accent/thick borders
  textColor?: string;          // primary body text
  mutedColor?: string;         // secondary/muted body text
  headingColor?: string;       // headings on dark backgrounds
  eyebrowColor?: string;       // eyebrow / kicker text
  footerTextColor?: string;    // footer muted text
  logoUrl?: string;            // trust logo image URL
}

const asset = (name: string) => readFileSync(new URL("./email-assets/" + name, import.meta.url));
const artwork = [
  { content: asset("ngt-logo.png"), contentType: "image/png" },
  { content: asset("ngt-diya.jpg"), contentType: "image/jpeg" },
] as const;
// Both images live in the Trust's Cloudinary account under versioned, content-hashed names, so a website redesign or a
// changed file can never break the artwork in emails already sent. Download mode embeds the same files (data: URLs).
export const EMAIL_LOGO_URL = "https://res.cloudinary.com/dq8fqakjf/image/upload/v1797316974/namo-gange/email-assets/ngt-logo-8ca6917197a8.png";
export const EMAIL_DIYA_URL = "https://res.cloudinary.com/dq8fqakjf/image/upload/f_png/v1797317005/namo-gange/email-assets/ngt-diya-38a759774f36.png";
const emailImages = [
  EMAIL_LOGO_URL,
  EMAIL_DIYA_URL,
] as const;
/** Self-contained images for downloadable receipts (rendered to PDF in the browser). */
const downloadImages = artwork.map(({ content, contentType }) => `data:${contentType};base64,${content.toString("base64")}`);

/** Embed only bundled artwork. Custom editor URLs remain remote and are never fetched by the server. */
export function embedEmailArtwork(html: string) {
  const attachments = [];
  for (const [index, url] of emailImages.entries()) {
    const source = 'src="' + url + '"';
    if (!html.includes(source)) continue;
    const cid = "ngt-" + index + "@namogange.org";
    html = html.replaceAll(source, 'src="cid:' + cid + '"');
    attachments.push({ ...artwork[index], cid, contentDisposition: "inline" as const,
      filename: index === 0 ? "ngt-logo.png" : "ngt-diya.jpg" });
  }
  return { html, attachments };
}

const map: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const esc = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, char => map[char]);
const present = (field: Field) => field[1] !== undefined && field[1] !== null && String(field[1]).trim() !== "";

const SANS = "Arial, Helvetica, sans-serif";
const SERIF = "Georgia, 'Times New Roman', serif";
const HINDI = "Georgia, 'Noto Serif Devanagari', 'Nirmala UI', serif";
const font = (size: number, line: number, weight: "bold" | "normal", family = SANS) =>
  `font-family:${family};font-size:${size}px;line-height:${line}px;font-weight:${weight};`;
const TABLE = 'role="presentation" cellpadding="0" cellspacing="0" border="0"';
const spacer = (height: number) => `<div aria-hidden="true" style="height:${height}px;line-height:${height}px;font-size:1px;mso-line-height-rule:exactly;">&nbsp;</div>`;

function cell(field: Field, width: string, divider: boolean) {
  return `<td class="stack field" width="${width}" valign="top" style="padding:8px 12px;${divider ? "border-left:1px solid #E3D7C8;" : ""}">` +
    `<div style="${font(11, 15, "bold")}color:#89341F;">${esc(field[0].toUpperCase())}</div>` +
    `<div style="padding-top:3px;${font(15, 22, "bold")}color:#192538;word-wrap:break-word;word-break:break-word;">${esc(field[1])}</div></td>`;
}

function grid(rows: Field[][], dividers: boolean) {
  return rows.map(row => row.filter(present)).filter(row => row.length).map(row => {
    const width = (100 / row.length).toFixed(2) + "%";
    return `<table ${TABLE} width="100%" style="width:100%;table-layout:fixed;"><tr>${row.map((field, index) => cell(field, width, dividers && index > 0)).join("")}</tr></table>`;
  }).join("");
}

function longFields(fields: Field[] = []) {
  return fields.filter(present).map(field =>
    `<div style="margin:4px 9px 1px;padding:9px 3px 2px;border-top:1px solid #E3D7C8;">` +
    `<div style="${font(11, 15, "bold")}color:#89341F;">${esc(field[0].toUpperCase())}</div>` +
    `<div style="padding-top:3px;${font(15, 22, "bold")}color:#192538;word-wrap:break-word;word-break:break-word;white-space:pre-line;">${esc(field[1])}</div></div>`).join("");
}

function button(item: EmailButton, accent: string) {
  const primary = item.tone !== "outline";
  const bg = primary ? accent : "#FFFFFF";
  const color = primary ? "#FFFFFF" : accent;
  return `<td bgcolor="${bg}" style="background:${bg};border:1px solid ${accent};border-radius:5px;padding:11px 17px;mso-padding-alt:11px 17px;">` +
    `<a href="${esc(item.href)}" style="${font(15, 21, "bold")}color:${color};text-decoration:none;display:inline-block;">${esc(item.label)}</a></td>`;
}

export function renderEmail(spec: EmailSpec, mode: "email" | "download" = "email") {
  const [logo, defaultDiya] = mode === "email" ? emailImages : downloadImages;
  const diya = spec.heroImageUrl?.trim() ? spec.heroImageUrl.trim() : defaultDiya;
  const logoUrl = spec.logoUrl?.trim() ? spec.logoUrl.trim() : logo;
  // Theme with NGT brand defaults
  const accent = spec.accentColor?.trim() || "#A94328";
  const bg = spec.bgColor?.trim() || "#F1E9DE";
  const card = spec.cardBg?.trim() || "#FFFDFA";
  const hero = spec.heroBg?.trim() || "#111D2D";
  const footer = spec.footerBg?.trim() || "#101928";
  const border = spec.borderColor?.trim() || "#E3D7C8";
  const accentBorder = spec.accentBorderColor?.trim() || accent;
  const text = spec.textColor?.trim() || "#192538";
  const muted = spec.mutedColor?.trim() || "#50596B";
  const heading = spec.headingColor?.trim() || "#FFFFFF";
  const eyebrow = spec.eyebrowColor?.trim() || "#F3C890";
  const footerText = spec.footerTextColor?.trim() || "#CBD5E1";
  const refFields = (spec.reference.fields ?? []).map(row => row.filter(present)).filter(row => row.length);
  const html =
    `<!doctype html><html lang="en" xmlns="http://www.w3.org/1999/xhtml" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office"><head>` +
    `<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="X-UA-Compatible" content="IE=edge">` +
    `<meta name="x-apple-disable-message-reformatting"><meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light">` +
    `<title>${esc(spec.title)}</title>` +
    `<!--[if mso]><xml><o:OfficeDocumentSettings><o:AllowPNG/><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml><style>table,td,div,p,a,h1,h2{font-family:Arial,Helvetica,sans-serif!important}h1,h2{font-family:Georgia,'Times New Roman',serif!important}</style><![endif]-->` +
    `<style>body{margin:0;padding:0;-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%}table,td{mso-table-lspace:0pt;mso-table-rspace:0pt;border-collapse:collapse}img{-ms-interpolation-mode:bicubic;border:0;outline:none;text-decoration:none}a[x-apple-data-detectors]{color:inherit!important;text-decoration:none!important}` +
    `@media only screen and (max-width:520px){.body-pad{padding:19px 16px!important}.header-pad{padding:11px 16px!important}.stack{display:block!important;width:auto!important}.hero-copy{padding:19px 16px!important}.hero-image{padding:0 16px 13px!important}.hero-image img{max-width:100%!important}.field{border-left:0!important;padding:6px 11px!important}.foot-stack{display:block!important;text-align:left!important;padding:4px 0!important;width:auto!important}.ref-note{font-size:11px!important}.btn-gap{display:block!important;height:8px!important;width:auto!important}}` +
    `@media print{body{-webkit-print-color-adjust:exact;print-color-adjust:exact}@page{size:A4;margin:10mm}}</style></head>` +
    `<body style="margin:0;padding:0;background:${bg};${font(16, 25, "normal")}">` +
    `<div aria-hidden="true" style="display:none;visibility:hidden;overflow:hidden;opacity:0;color:transparent;mso-hide:all;max-height:0;max-width:0;font-size:1px;line-height:1px;">${esc(spec.preheader)}</div>` +
    `<table ${TABLE} width="100%" bgcolor="${bg}" style="width:100%;background:${bg};"><tr><td align="center" style="padding:16px 8px;">` +
    `<!--[if mso]><table ${TABLE} width="640" align="center"><tr><td><![endif]-->` +
    `<table ${TABLE} width="100%" bgcolor="${card}" style="width:100%;max-width:640px;background:${card};border-top:4px solid ${accentBorder};">` +
    // header
    `<tr><td class="header-pad" style="padding:12px 26px;"><table ${TABLE} width="100%" style="width:100%;"><tr>` +
    `<td valign="middle" width="44%"><img src="${esc(logoUrl)}" width="134" height="56" alt="Namo Gange Trust" style="display:block;width:100%;max-width:134px;height:auto;border:0;"></td>` +
    `<td valign="middle" align="right" width="56%"><div style="${font(10, 15, "bold")}color:${accent};">NAMO GANGE TRUST</div>` +
    `<div style="${font(13, 18, "bold")}color:${text};">${esc(spec.department.toUpperCase())}</div></td></tr></table></td></tr>` +
    // hero
    `<tr><td><table ${TABLE} width="100%" bgcolor="${hero}" style="width:100%;background:${hero};border-bottom:3px solid ${accentBorder};"><tr>` +
    `<td class="stack hero-copy" valign="middle" width="58%" bgcolor="${hero}" style="background:${hero};padding:23px 9px 23px 28px;">` +
    `<p style="margin:0 0 12px;color:${eyebrow};${font(10, 16, "bold")}letter-spacing:.5px;">${esc(spec.eyebrow.toUpperCase())}</p>` +
    `<h1 style="margin:0;${font(34, 39, "bold", SERIF)}color:${heading};">${esc(spec.headline)}<br><em style="font-weight:normal;color:${eyebrow};">${esc(spec.headlineAccent)}</em></h1>` +
    `<p lang="hi" style="margin:13px 0 0;color:${eyebrow};${font(15, 22, "normal", HINDI)}">सेवा ही साधना है</p></td>` +
    `<td class="stack hero-image" width="42%" valign="middle" align="center" bgcolor="${hero}" style="background:${hero};padding:22px 26px 22px 6px;">` +
    `<img src="${esc(diya)}" width="210" height="151" alt="A lit diya beside the Ganga at dawn" style="display:block;margin:0 auto;width:100%;max-width:210px;height:auto;border:1px solid #6B4A2E;border-radius:8px;"></td></tr></table></td></tr>` +
    // body
    `<tr><td class="body-pad" style="padding:23px 27px 25px;">` +
    `<p style="margin:0 0 8px;color:${text};${font(17, 26, "bold")}">${esc(spec.greeting)}</p>` +
    spec.intro.map((text,index) => `<p style="margin:0 0 15px;color:${muted};${font(16, 25, "normal")}">${spec.formattedIntro?.[index] ?? esc(text)}</p>`).join("") +
    // reference box
    `<table ${TABLE} width="100%" bgcolor="${card}" style="width:100%;background:${card};border:1px solid ${border};border-left:4px solid ${accentBorder};">` +
    `<tr><td style="padding:12px 14px;"><div style="color:${accent};${font(11, 16, "bold")}">${esc(spec.reference.label.toUpperCase())}</div>` +
    (spec.reference.copyable
      ? `<div style="margin-top:6px;padding:9px 11px;background:#FFFFFF;border:1px dashed ${accent};border-radius:5px;color:${text};font-family:'Courier New',Courier,monospace;font-size:17px;line-height:24px;font-weight:bold;letter-spacing:.5px;word-break:break-all;-webkit-user-select:all;user-select:all;">${esc(spec.reference.value)}</div>` +
        `<div style="margin-top:5px;color:${muted};${font(12, 17, "normal")}">Tap or double-click the code to select it, then copy.</div></td>`
      : `<div style="margin-top:3px;color:${text};${font(23, 29, "bold")}word-wrap:break-word;word-break:break-word;">${esc(spec.reference.value)}</div></td>`) +
    `<td class="ref-note" valign="middle" align="right" style="padding:12px 14px 12px 6px;color:${text};${font(13, 18, "bold")}">${esc(spec.reference.note)}</td></tr>` +
    (refFields.length ? `<tr><td colspan="2" style="padding:1px 6px 9px;border-top:1px solid ${border};">${grid(refFields, true)}</td></tr>` : "") +
    `</table>` +
    // detail sections
    (spec.sections ?? []).filter(section => section.rows.some(row => row.some(present)) || (section.long ?? []).some(present)).map(section =>
      spacer(13) +
      `<table ${TABLE} width="100%" bgcolor="${card}" style="width:100%;background:${card};border:1px solid ${border};"><tr><td style="padding:12px 13px 6px;">` +
      `<h2 style="margin:0;padding:0 0 8px;border-bottom:1px solid ${border};color:${text};${font(20, 25, "bold", SERIF)}">${esc(section.title)}</h2></td></tr>` +
      `<tr><td style="padding:0 4px 8px;">${grid(section.rows, false)}${longFields(section.long)}</td></tr></table>`).join("") +
    (spec.next ? `<h2 style="margin:19px 0 7px;color:${text};${font(22, 27, "bold", SERIF)}">${esc(spec.next.title)}</h2>` +
      `<p style="margin:0 0 17px;color:${muted};${font(16, 25, "normal")}">${esc(spec.next.text)}</p>` : "") +
    (spec.buttons?.length && mode === "email" ? spacer(15) + `<table ${TABLE}><tr>${spec.buttons.map(b => button(b, accent)).join(`<td class="btn-gap" width="10" style="width:10px;font-size:1px;line-height:1px;">&nbsp;</td>`)}</tr></table>` + spacer(8) : "") +
    (spec.note ? `<p style="margin:0 0 15px;color:${muted};${font(14, 22, "normal")}">${spec.formattedNote ?? esc(spec.note)}</p>` : "") +
    (spec.signoff ? `<p style="margin:0 0 2px;color:${muted};${font(15, 23, "normal")}">With gratitude and sewa bhaav,</p>` +
      `<p style="margin:0;color:${text};${font(16, 25, "bold")}">${esc(spec.signoff)}</p>` +
      `<p style="margin:0;color:${muted};${font(15, 23, "normal")}">Namo Gange Trust</p>` : "") +
    `</td></tr>` +
    // footer
    `<tr><td class="body-pad" bgcolor="${footer}" style="padding:15px 26px;background:${footer};border-top:2px solid ${accentBorder};">` +
    `<table ${TABLE} width="100%" style="width:100%;"><tr><td class="foot-stack" valign="middle">` +
    `<div style="${font(20, 26, "bold", SERIF)}color:${heading};">Namo Gange Trust</div>` +
    `<div style="margin-top:3px;color:${footerText};${font(11, 17, "normal")}">Serving Humanity &middot; Preserving Nature &middot; Awakening Divinity</div></td>` +
    `<td class="foot-stack" align="right" valign="middle"><a href="mailto:info@namogange.org" style="color:${eyebrow};${font(12, 17, "bold")}text-decoration:underline;">info@namogange.org</a>` +
    `<div lang="hi" style="color:${eyebrow};${font(14, 20, "normal", HINDI)}">नमो गंगे</div></td></tr></table></td></tr>` +
    `</table><!--[if mso]></td></tr></table><![endif]--></td></tr></table></body></html>`;

  return { html, text: plainText(spec) };
}

export interface EventEmailMeta {
  subject: string;
  department: string;
  eyebrow: string;
  headline: string;
  headlineAccent: string;
  reference: string;
  bodyText: string;
  note?: string;
  heroImageUrl?: string;
  actionUrl?: string;
  actionLabel?: string;
}

/** Renders plain-text event copy into the standard IHWE-styled NGT email layout. */
export function renderEventEmailHtml(meta: EventEmailMeta, delivery?: Delivery): string {
  return renderEventEmail(meta,delivery).html;
}
export function renderEventEmail(meta: EventEmailMeta, delivery?: Delivery) {
  const blocks = meta.bodyText.trim().split(/\n\s*\n/).map(b => b.trim()).filter(Boolean);
  const greeting = blocks[0] ?? "Hello,";
  const last = blocks.length > 2 ? blocks[blocks.length - 1] : "";
  const intro = blocks.length > 2 ? blocks.slice(1, -1) : blocks.slice(1);
  const signoff = last
    ? last.split(/\n+/).map(s => s.trim()).filter(s => s && !/^namo gange trust$/i.test(s)).join(" ")
    : meta.department + " Team";
  const safeUrl = meta.actionUrl && /^https?:\/\//i.test(meta.actionUrl) ? meta.actionUrl : "";

  const spec: EmailSpec = {
    title: meta.subject,
    preheader: `${meta.department} · ${meta.headline} · ${meta.reference}`,
    department: meta.department,
    eyebrow: meta.eyebrow,
    headline: meta.headline,
    headlineAccent: meta.headlineAccent,
    greeting,
    intro,
    reference: { label: "Reference number", value: meta.reference },
    ...(meta.note?.trim() ? { note: meta.note.trim() } : {}),
    ...(meta.heroImageUrl?.trim() ? { heroImageUrl: meta.heroImageUrl.trim() } : {}),
    ...(safeUrl ? { buttons: [{ label: meta.actionLabel || "Open submission", href: safeUrl }] } : {}),
    signoff: signoff || meta.department + " Team",
  };
  return renderDelivery(spec,delivery);
}

export function renderDelivery(spec:EmailSpec,delivery?:Delivery) {
  const edited=applyEmail({subject:spec.title,spec, templateVars:delivery?.vars},delivery?.override?.values);
  const rendered = {subject:edited.subject,...renderEmail(edited.spec)};
  if (delivery) delivery.email=rendered;
  return rendered;
}

/** Plain-text alternative: improves deliverability and is what text-only clients show. */
function plainText(spec: EmailSpec) {
  const line = (field: Field) => present(field) ? field[0] + ": " + String(field[1]).trim() : "";
  const parts = [
    spec.greeting, "", ...spec.intro.flatMap(text => [text, ""]),
    spec.reference.label + ": " + spec.reference.value,
    ...(spec.reference.fields ?? []).flat().map(line),
    ...(spec.sections ?? []).flatMap(section => ["", section.title, ...section.rows.flat().map(line), ...(section.long ?? []).map(line)]),
    ...(spec.next ? ["", spec.next.title, spec.next.text] : []),
    ...(spec.buttons ?? []).map(item => item.label + ": " + item.href),
    ...(spec.note ? ["", spec.note] : []),
    ...(spec.signoff ? ["", "With gratitude and sewa bhaav,", spec.signoff, "Namo Gange Trust"] : []),
    "", "Namo Gange Trust | info@namogange.org",
  ];
  return parts.filter((value, index, all) => value !== "" || all[index - 1] !== "").join("\n").trim();
}
