import { parseFragment, type DefaultTreeAdapterTypes } from "parse5";
import { escapeHtml, safeRichUrl } from "../richHtml.ts";
import type { EmailSpec } from "../emailLayout.ts";
import type { Letter } from "../emailTemplates.ts";

export const colourKeys = [
  "accentColor",
  "bgColor",
  "cardBg",
  "heroBg",
  "footerBg",
  "borderColor",
  "accentBorderColor",
  "textColor",
  "mutedColor",
  "headingColor",
  "eyebrowColor",
  "footerTextColor",
] as const;
export const hexColour = /^#[0-9a-f]{6}$/i;

export function fill(text: string, vars: Record<string, string>) {
  return text.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (token, key: string) =>
    Object.hasOwn(vars, key) ? vars[key] : token,
  );
}

// Only formatting produced by the inline toolbar. Substitutions go into text nodes, never attributes.
export function formatted(source: string, vars: Record<string, string>) {
  let text = "";
  function walk(node: DefaultTreeAdapterTypes.ChildNode): string {
    if (node.nodeName === "#text" && "value" in node) {
      const value = fill(node.value, vars);
      text += value;
      return escapeHtml(value).replace(/\n/g, "<br>");
    }
    if (!("tagName" in node) || ["script", "style", "iframe", "object", "svg"].includes(node.tagName)) return "";
    const tag = node.tagName;
    if (tag === "br") {
      text += "\n";
      return "<br>";
    }
    const inner = node.childNodes.map(walk).join("");
    if (["b", "strong", "i", "em", "u"].includes(tag)) return "<" + tag + ">" + inner + "</" + tag + ">";
    const attr = (name: string) => node.attrs.find((a) => a.name === name)?.value ?? "";
    if (tag === "a" && /^(https:\/\/|mailto:|tel:)/i.test(attr("href")) && safeRichUrl(attr("href"))) {
      text += " (" + attr("href") + ")";
      return '<a href="' + escapeHtml(attr("href")) + '">' + inner + "</a>";
    }
    if (tag === "font" && hexColour.test(attr("color")))
      return '<span style="color:' + attr("color") + '">' + inner + "</span>";
    if (tag === "div" || tag === "p") {
      text += "\n";
      return inner + "<br>";
    }
    return inner;
  }
  const html = parseFragment(source).childNodes.map(walk).join("");
  return { text: text.trim(), html };
}

export function applyEmail(letter: Letter, values: Record<string, string> = {}) {
  const vars = letter.templateVars ?? {}, { writtenFee } = letter;
  // Staff wording saved while the usual fee was charged has that amount typed in
  if (writtenFee && vars.amount) values = Object.fromEntries(Object.entries(values).map(([key, value]) => [key, value.replaceAll(writtenFee, vars.amount)]));
  const v = (key: string) => fill(values[key]?.trim() ?? "", vars);
  const subject = (v("subject") || letter.subject).replace(/[\r\n]/g, " ");
  const spec: EmailSpec = { ...letter.spec };
  if (v("heading")) spec.headline = v("heading");
  if (v("headlineAccent")) spec.headlineAccent = v("headlineAccent");
  if (values.intro?.trim()) {
    const blocks = values.intro
      .split(/\n{2,}/)
      .map((x) => formatted(x, vars))
      .filter((x) => x.text);
    if (blocks.length) {
      spec.intro = blocks.map((x) => x.text);
      spec.formattedIntro = blocks.map((x) => x.html);
    }
  }
  if (values.outro?.trim()) {
    const note = formatted(values.outro, vars);
    if (note.text) {
      spec.note = note.text;
      spec.formattedNote = note.html;
    }
  }
  for (const key of colourKeys) if (hexColour.test(values[key] ?? "")) spec[key] = values[key];
  for (const [key, target] of [
    ["heroImage", "heroImageUrl"],
    ["logoUrl", "logoUrl"],
  ] as const) {
    const url = values[key]?.trim();
    if (url && /^https:\/\//i.test(url) && safeRichUrl(url, true)) spec[target] = url;
  }
  return { ...letter, subject, spec };
}
