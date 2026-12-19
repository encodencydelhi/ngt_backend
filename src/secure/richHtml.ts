import { parseFragment, type DefaultTreeAdapterTypes } from "parse5";

const tags = new Set([
  "a", "b", "blockquote", "br", "caption", "code", "del", "div", "em", "figcaption", "figure",
  "font", "h1", "h2", "h3", "h4", "h5", "h6", "hr", "i", "iframe", "img", "li", "ol", "p",
  "pre", "s", "small", "span", "strong", "sub", "sup", "table", "tbody", "td", "th",
  "thead", "tfoot", "tr", "u", "ul",
]);
const discard = new Set([
  "script", "style", "svg", "math", "object", "embed", "template", "noscript",
  "form", "input", "button", "select", "textarea", "link", "meta", "base",
]);
const voidTags = new Set(["br", "hr", "img"]);

export function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

export function safeRichUrl(value: string, image = false): boolean {
  if (!value || /[\s\\\u0000-\u001f\u007f]/u.test(value)) return false;
  if (/^\/(?!\/)/.test(value)) return true;
  if (!image && /^(?:#|mailto:|tel:)/i.test(value)) return true;
  try {
    const url = new URL(value);
    return (url.protocol === "https:" || (!image && url.protocol === "http:"))
      && !url.username && !url.password;
  } catch {
    return false;
  }
}

function safeColor(value: string): boolean {
  return /^(?:#[a-f\d]{3,8}|[a-z]{1,24}|rgba?\([\d\s.,%]+\))$/i.test(value);
}

function cleanStyle(value: string): string {
  const cleaned: string[] = [];
  for (const part of value.split(";")) {
    const [key, ...rest] = part.split(":");
    const property = key.trim().toLowerCase();
    const val = rest.join(":").trim().toLowerCase();
    if (property === "color" && safeColor(val)) cleaned.push("color:" + val);
    if (property === "text-align" && /^(left|right|center|justify)$/.test(val)) cleaned.push("text-align:" + val);
    if (property === "font-weight" && /^(normal|bold|[1-9]00)$/.test(val)) cleaned.push("font-weight:" + val);
    if (property === "font-style" && /^(normal|italic)$/.test(val)) cleaned.push("font-style:" + val);
    if (property === "text-decoration" && /^(none|underline|line-through)$/.test(val)) cleaned.push("text-decoration:" + val);
  }
  return cleaned.join(";");
}

type Child = DefaultTreeAdapterTypes.ChildNode;

function render(node: Child, depth: number): string {
  if (depth > 100) return "";
  if ("value" in node && node.nodeName === "#text") return escapeHtml(node.value);
  if (!("tagName" in node) || node.namespaceURI !== "http://www.w3.org/1999/xhtml") return "";
  const tag = node.tagName;
  if (discard.has(tag)) return "";
  const content = node.childNodes.map(child => render(child, depth + 1)).join("");
  if (!tags.has(tag)) return content;
  const attrs = new Map(node.attrs.filter(attr => !attr.namespace && !attr.prefix).map(attr => [attr.name, attr.value]));
  const safe: string[] = [];
  const add = (name: string, value: string) => safe.push(" " + name + "=\"" + escapeHtml(value) + "\"");
  const href = attrs.get("href");
  const src = attrs.get("src");
  if (tag === "a" && href && safeRichUrl(href)) {
    add("href", href);
    if (attrs.get("target") === "_blank") {
      add("target", "_blank");
      add("rel", "noopener noreferrer");
    }
  }
  if (tag === "iframe") {
    if (!src || !/^https:\/\/(?:www\.)?youtube(?:-nocookie)?\.com\/embed\/[a-zA-Z0-9_-]{11}(?:\?[^\s\\<>"']*)?$/.test(src)) return "";
    add("src", src);
    add("loading", "lazy");
    add("referrerpolicy", "strict-origin-when-cross-origin");
    add("sandbox", "allow-scripts allow-same-origin allow-presentation");
    add("allowfullscreen", "");
  }
  if (tag === "img") {
    if (!src || !safeRichUrl(src, true)) return "";
    add("src", src);
    add("alt", attrs.get("alt") ?? "");
    if (attrs.get("loading") === "lazy") add("loading", "lazy");
    for (const name of ["width", "height"]) {
      const value = attrs.get(name);
      if (value && /^\d{1,4}$/.test(value)) add(name, value);
    }
  }
  if (tag === "ol") {
    const start = attrs.get("start");
    const type = attrs.get("type");
    if (start && /^-?\d{1,6}$/.test(start)) add("start", start);
    if (type && /^[1aAiI]$/.test(type)) add("type", type);
  }
  if (tag === "td" || tag === "th") {
    for (const name of ["colspan", "rowspan"]) {
      const value = attrs.get(name);
      if (value && /^[1-9]\d{0,2}$/.test(value)) add(name, value);
    }
  }
  const title = attrs.get("title");
  if (title) add("title", title);
  let style = cleanStyle(attrs.get("style") ?? "");
  const color = attrs.get("color");
  if (tag === "font" && color && safeColor(color)) style = [style, "color:" + color].filter(Boolean).join(";");
  if (style) add("style", style);
  const outputTag = tag === "font" ? "span" : tag;
  const opening = "<" + outputTag + safe.join("") + ">";
  return voidTags.has(tag) ? opening : opening + (tag === "iframe" ? "" : content) + "</" + outputTag + ">";
}

/** Parse HTML using the HTML standard, then rebuild only the supported elements and attributes. */
export function sanitizeRichHtml(input: unknown): string {
  if (typeof input !== "string" || !input) return "";
  return parseFragment(input).childNodes.map(node => render(node, 0)).join("");
}
