// SSRF guard for the audit crawler and link checker. Pages link to third-party addresses, so every connection the
// audit opens resolves its host here first and refuses private, loopback and link-local addresses. The audited
// website itself is allowed whatever it resolves to (a local WEBSITE_URL such as http://localhost:3002 in development).
import dns from "node:dns";
import type { LookupFunction } from "node:net";
import { isPrivateIp } from "../../media/ssrf.ts";
import { getSiteHost } from "./seoSite.ts";

const bare = (host: string) => host.toLowerCase().replace(/^www\./, "").replace(/^\[|\]$/g, "");

function isAuditedHost(hostname: string): boolean {
  try {
    return bare(hostname) === bare(getSiteHost());
  } catch {
    return false;
  }
}

/** A `lookup` for http/https/tls requests that fails the connection when the host resolves to a private address. */
export const guardedLookup: LookupFunction = (hostname, options, callback) => {
  dns.lookup(hostname, { ...options, all: true }, (error, addresses) => {
    if (error) {
      callback(error, "", 4);
      return;
    }
    const list = Array.isArray(addresses) ? addresses : [];
    const first = list[0];
    if (!first) {
      callback(new Error("Host did not resolve"), "", 4);
      return;
    }
    if (!isAuditedHost(hostname) && list.some(entry => isPrivateIp(entry.address))) {
      callback(new Error("Blocked: the address resolves to a private network"), "", 4);
      return;
    }
    if (options.all) callback(null, list);
    else callback(null, first.address, first.family);
  });
};

/** Literal IP hosts skip DNS, so they are checked directly. */
export function assertPublicHost(hostname: string) {
  if (!isAuditedHost(hostname) && isPrivateIp(bare(hostname))) throw new Error("Blocked: private network address");
}
