/*
 * The website Ganga reads and answers from. Ganga's manual (v2.0, "Website"): website answers only from approved
 * addresses — the company's own sites, namogange.org and Moksha Sewa's mokshasewa.org (CHATBOT_APPROVED_SITES can
 * list others, comma-separated). A staging, local or any other copy of the site is never read: the live site is read
 * instead.
 */

const OFFICIAL_SITE = "https://namogange.org";

const APPROVED_SITES = (process.env.CHATBOT_APPROVED_SITES || "namogange.org,mokshasewa.org")
  .split(",")
  .map((site) =>
    site
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\//, "")
      .replace(/^www\./, "")
      .replace(/[/:].*$/, "")
  )
  .filter(Boolean);

/** An address on one of the approved sites (https only) */
export const isApprovedSite = (url: string) => {
  try {
    const { protocol, hostname } = new URL(url);
    const host = hostname.toLowerCase().replace(/^www\./, "");
    return protocol === "https:" && APPROVED_SITES.some((site) => host === site || host.endsWith(`.${site}`));
  } catch {
    return false;
  }
};

/** The website to read: CHATBOT_SITE_URL, the live site's or the frontend's address — the first that is approved */
export const siteUrl = () =>
  [process.env.CHATBOT_SITE_URL, process.env.LIVE_SITE_URL, process.env.FRONTEND_URL]
    .map((url) => String(url || "").trim().replace(/\/+$/, ""))
    .find((url) => url && isApprovedSite(url)) || OFFICIAL_SITE;
