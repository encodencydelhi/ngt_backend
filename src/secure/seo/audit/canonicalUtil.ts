// Canonical URL helpers (ported from the Moksha Sewa SEO audit).

export function pageKeyOf(path: string): string {
  const k = (path || "/").toLowerCase().replace(/^\/+|\/+$/g, "");
  return !k || k === "home" || k === "index" ? "home" : k;
}

/**
 * Extracts a clean canonical URL from either a raw URL string or a full <link rel="canonical" href="..." /> tag.
 */
export function extractCanonicalUrl(rawUrl?: string | null, rawTag?: string | null): string | null {
  if (rawUrl && typeof rawUrl === "string" && rawUrl.trim()) {
    const val = rawUrl.trim();
    const m = val.match(/href\s*=\s*["']([^"']+)["']/i);
    if (m && m[1]) return m[1].trim();
    // In case someone pasted an entire HTML tag or extra brackets
    const cleaned = val.replace(/<[^>]*>/g, "").trim();
    if (cleaned) return cleaned;
  }
  if (rawTag && typeof rawTag === "string" && rawTag.trim()) {
    const val = rawTag.trim();
    const m = val.match(/href\s*=\s*["']([^"']+)["']/i);
    if (m && m[1]) return m[1].trim();
    const cleaned = val.replace(/<[^>]*>/g, "").trim();
    if (cleaned) return cleaned;
  }
  return null;
}

export interface CanonicalValidationResult {
  ok: boolean;
  status: "missing" | "valid_self" | "invalid_url" | "insecure_http" | "wrong_domain" | "points_elsewhere";
  title: string;
  detail: string;
  expectedUrl: string;
  actualUrl: string | null;
}

/**
 * Validates whether a candidate canonical URL is valid, accessible, and self-referencing for the given route.
 */
export function validateCanonical(
  candidate: string | null | undefined,
  route: string,
  siteOrigin: string,
): CanonicalValidationResult {
  const cleanRoute = (route || "/").split(/[?#]/)[0].replace(/\/+$/, "") || "/";
  const cleanOrigin = siteOrigin.replace(/\/+$/, "");
  const expectedUrl = `${cleanOrigin}${cleanRoute === "/" ? "" : cleanRoute}`;

  if (!candidate || !candidate.trim()) {
    return {
      ok: false,
      status: "missing",
      title: "Missing canonical link",
      detail: "Add a self-referencing canonical URL.",
      expectedUrl,
      actualUrl: null,
    };
  }

  const raw = candidate.trim();
  if (!/^https?:\/\//i.test(raw)) {
    return {
      ok: false,
      status: "invalid_url",
      title: "Relative or invalid canonical URL",
      detail: `The canonical URL "${raw}" is not an absolute URL. Canonical URLs must start with https://.`,
      expectedUrl,
      actualUrl: raw,
    };
  }

  let candUrl: URL;
  try {
    candUrl = new URL(raw);
  } catch {
    return {
      ok: false,
      status: "invalid_url",
      title: "Invalid canonical URL",
      detail: `The canonical URL "${raw}" is malformed or not a valid URL.`,
      expectedUrl,
      actualUrl: raw,
    };
  }

  if (candUrl.protocol !== "http:" && candUrl.protocol !== "https:") {
    return {
      ok: false,
      status: "invalid_url",
      title: "Invalid canonical protocol",
      detail: `The canonical URL "${raw}" uses an invalid protocol (${candUrl.protocol}). Use https://.`,
      expectedUrl,
      actualUrl: raw,
    };
  }

  const originUrl = new URL(siteOrigin);
  // Check protocol: if site origin is https, canonical must use https
  if (originUrl.protocol === "https:" && candUrl.protocol === "http:") {
    return {
      ok: false,
      status: "insecure_http",
      title: "Insecure HTTP canonical URL",
      detail: `The canonical URL uses insecure http:// ("${raw}"). Use https:// to prevent search index confusion.`,
      expectedUrl,
      actualUrl: raw,
    };
  }

  // Check domain (without "www.")
  const candHost = candUrl.hostname.toLowerCase().replace(/^www\./, "");
  const originHost = originUrl.hostname.toLowerCase().replace(/^www\./, "");
  if (candHost !== originHost) {
    return {
      ok: false,
      status: "wrong_domain",
      title: "Canonical points to a different domain",
      detail: `The canonical URL points to external domain "${candUrl.hostname}" (${raw}) instead of "${originUrl.hostname}". Google may attribute page ranking to the external domain.`,
      expectedUrl,
      actualUrl: raw,
    };
  }

  // Check path
  const candPath = (candUrl.pathname || "/").replace(/\/+$/, "") || "/";
  if (candPath.toLowerCase() !== cleanRoute.toLowerCase()) {
    return {
      ok: false,
      status: "points_elsewhere",
      title: "Canonical points to a different page",
      detail: `The canonical link points to "${raw}" (path ${candPath}), but this page's route is "${cleanRoute}". Search engines may index the other page instead of this one.`,
      expectedUrl,
      actualUrl: raw,
    };
  }

  // Check query parameters or hash
  if (candUrl.search || candUrl.hash) {
    return {
      ok: false,
      status: "points_elsewhere",
      title: "Canonical contains query parameters or hash",
      detail: `The canonical URL contains query parameters or hash (${raw}). Canonical URLs should be clean URLs without query parameters.`,
      expectedUrl,
      actualUrl: raw,
    };
  }

  return {
    ok: true,
    status: "valid_self",
    title: "Canonical tag valid",
    detail: `A valid self-referencing canonical tag (${expectedUrl}) is set.`,
    expectedUrl,
    actualUrl: raw,
  };
}
