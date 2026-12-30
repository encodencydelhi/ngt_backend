import { z } from "zod";
import { text } from "../validation.ts";

/** The parts of a location page that staff can leave out on one page */
export const PAGE_PARTS = ["places", "missions", "events", "donate", "stories", "more", "elsewhere"] as const;

/** An uploaded picture or a file of the website itself, never a picture on someone else's server */
const picture = z.string().trim().max(500).refine((value) => {
  if (!value || /^\/(?!\/)[\w ./-]+\.(?:webp|jpe?g|png|avif)$/i.test(value)) return true;
  const url = URL.canParse(value) ? new URL(value) : null;
  return url?.protocol === "https:" && url.hostname === "res.cloudinary.com" && url.pathname.includes("/image/upload/");
}, "Upload the picture here, or use one from the website.");

/** What staff changed in the look of one page. An empty field means the automatic one. */
export const pageLook = z.strictObject({
  heading: z.union([z.literal(""), text(2, 90)]), lead: z.union([z.literal(""), text(10, 300)]), picture, photo: picture,
  hide: z.array(z.enum(PAGE_PARTS)).max(PAGE_PARTS.length).transform((parts) => [...new Set(parts)]),
});
export type PageLook = z.infer<typeof pageLook>;

export const lookOf = ({ look }: { look?: PageLook }): PageLook => look ?? { heading: "", lead: "", picture: "", photo: "", hide: [] };

/** For visitors: only what staff changed */
export function publicLook({ look }: { look?: PageLook }) {
  const changed = Object.entries(look ?? {}).filter(([, value]) => value.length > 0);
  return changed.length ? { look: Object.fromEntries(changed) as Partial<PageLook> } : {};
}
