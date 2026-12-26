import { BlockList, isIP } from "node:net";
import { z } from "zod";

const optional = z.string().trim().optional().transform(value => value || undefined);
const origin = z.string().url().refine(value => {
  const url = new URL(value);
  return ["http:", "https:"].includes(url.protocol) && value === url.origin;
}, "Use an exact browser origin without a trailing slash");

export const logLevelSchema = z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]);
export type LogLevel = z.infer<typeof logLevelSchema>;
export const defaultLogLevel = (mode?: string): LogLevel => mode === "test" ? "warn" : "info";

const envFields = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  LOG_LEVEL: logLevelSchema.optional(),
  PORT: z.coerce.number().int().min(1).max(65535),
  SHUTDOWN_TIMEOUT_MS: z.coerce.number().int().min(1).max(9000).default(8000),
  HOST: z.string().min(1),
  MONGO_URL: z.string().regex(/^mongodb(?:\+srv)?:\/\//),
  ADMIN_ORIGIN: origin,
  // Canonical public website for messages, SEO and media redirects. Local previews have a separate origin.
  WEBSITE_URL: optional.transform(value => value?.replace(/\/+$/, "")).pipe(origin.optional()),
  WEBSITE_URL_LOCAL: optional.transform(value => value?.replace(/\/+$/, "")).pipe(origin.optional()),
  NGT_SSR_READ_KEY: optional.pipe(z.string().regex(/^[a-f0-9]{64}$/).optional()),
  OPENAI_API_KEY: optional,
  OPENAI_MODEL: optional,
  OPENAI_MODEL_FAST: optional,
  // SEO audit (src/secure/seo): second AI provider, used when OpenAI is not configured or fails.
  GEMINI_API_KEY: optional,
  GEMINI_MODEL: optional,
  // Live Google data for the admin dashboard and SEO audit. A service account with read access to the NGT GA4 property
  // and the NGT Search Console property. Empty: those panels say "not connected" and show no numbers.
  GA4_PROPERTY_ID: optional.pipe(z.string().regex(/^\d{4,15}$/, "Use the numeric GA4 property ID").optional()),
  GSC_SITE_URL: optional.pipe(z.string().regex(/^(?:sc-domain:[a-z0-9.-]+|https:\/\/[^\s]+\/)$/i, "Use sc-domain:example.org or an https:// URL prefix ending in /").optional()),
  GOOGLE_SERVICE_ACCOUNT_EMAIL: optional.pipe(z.email().optional()),
  GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY: optional,
  // Google PageSpeed Insights API key (optional; without it Google allows a small shared quota).
  PAGESPEED_API_KEY: optional,
  AGRITECH_TEAM_EMAIL: optional.pipe(z.email().optional()),
  AGRITECH_TEAM_WHATSAPP: optional.pipe(z.string().regex(/^\+[1-9]\d{7,14}$/).optional()),
  CORS_ORIGINS: z.string().transform(value => value.split(",").map(item => item.trim())).pipe(z.array(origin).min(1)),
  TRUST_PROXY: z.string().default("").transform(value => value.split(",").map(entry => entry.trim()).filter(entry => entry && entry !== "0")),
  ADMIN_PROXY_IPS: z.string().default("").transform(value => value.split(",").map(entry => entry.trim()).filter(Boolean)),
  ACCESS_TOKEN_KEY: z.string().regex(/^[\da-f]{64}$/i).refine(value => !/^(.)\1{63}$/.test(value) && new Set(value.toLowerCase()).size >= 10, "Use an independently generated random key"),
  DATA_ENCRYPTION_KEY: z.string().regex(/^[\da-f]{64}$/i).refine(value => !/^(.)\1{63}$/.test(value) && new Set(value.toLowerCase()).size >= 10, "Use an independently generated random key"),
  COOKIE_NAME: z.string().regex(/^[A-Za-z0-9_-]+$/),
  COOKIE_SECURE: z.enum(["true", "false"]).transform(value => value === "true"),
  COOKIE_SAME_SITE: z.literal("strict"),
  SMTP_HOST: optional,
  SMTP_PORT: optional.transform(value => value === undefined ? undefined : Number(value)).pipe(z.number().int().min(1).max(65535).optional()),
  SMTP_USER: optional,
  SMTP_PASS: optional,
  SMTP_FROM: optional,
  SMTP_SECURE: z.enum(["true", "false"]).default("false").transform(value => value === "true"),
  DONATION_MIN_INR: z.coerce.number().int().min(1).max(999999999).default(1),
  DONATION_MAX_INR: z.coerce.number().int().min(1).max(999999999).default(1000000),
  RAZORPAY_API_ORIGIN: origin.optional().or(z.literal("").transform(() => undefined)),
  RAZORPAY_KEY_ID: optional,
  RAZORPAY_KEY_SECRET: optional,
  RAZORPAY_WEBHOOK_SECRET: optional,
  ICOA_PAYMENTS_ENABLED: z.enum(["true", "false"]).default("false").transform(value => value === "true"),
  // AcharyaJiOnline.com ₹2,500 provider registration fee (src/secure/ajoPayments.ts): off until the Trust approves the fee policy
  AJO_PAYMENTS_ENABLED: z.enum(["true", "false"]).default("false").transform(value => value === "true"),
  RAZORPAY_MONTHLY_COUNT: z.coerce.number().int().min(1).max(120).default(12),
  TURNSTILE_SECRET: optional,
  TURNSTILE_INVISIBLE_SECRET: optional,
  TURNSTILE_VERIFY_URL: optional.pipe(z.url().optional()),
  OTP_DAILY_EMAIL_CAP: z.coerce.number().int().min(1).max(100_000).default(500),
  OTP_DAILY_MOBILE_CAP: z.coerce.number().int().min(1).max(100_000).default(500),
  OTP_MOBILE_ALLOWED_COUNTRY_CODES: z.string().default("+91").transform(v => v.split(",").map(s => s.trim()).filter(Boolean)),
  PUBLIC_OTP_WHATSAPP_URL: optional.pipe(z.url().optional()),
  OPUS_API_KEY: optional,
  // Team numbers for WhatsApp alerts on new forms and donations, comma-separated (10 digits or with 91 / +91).
  ADMIN_WHATSAPP_NUMBERS: z.string().default("").transform(value => value.split(",").map(item => item.replace(/[\s-]/g, "")).filter(Boolean))
    .pipe(z.array(z.string().regex(/^(\+?91)?[6-9]\d{9}$/, "Use 10-digit Indian mobile numbers")).max(10)),
  // Number shown at the end of visitor WhatsApp messages ("For any help, call or WhatsApp").
  WHATSAPP_CONTACT_PHONE: optional,
  FORM_NOTIFY_EMAIL: optional.pipe(z.email().optional()),
  // One team inbox and one team WhatsApp number per form; an empty one uses FORM_NOTIFY_EMAIL or ADMIN_WHATSAPP_NUMBERS (src/secure/teamInbox.ts). *_NOTIFICATIONS_ENABLED=false stops a mission's messages.
  CONTACT_TEAM_EMAIL: optional.pipe(z.email().optional()),
  CONTACT_TEAM_WHATSAPP: optional.pipe(z.string().regex(/^\+[1-9]\d{7,14}$/).optional()),
  SUPPORT_TEAM_EMAIL: optional.pipe(z.email().optional()),
  SUPPORT_TEAM_WHATSAPP: optional.pipe(z.string().regex(/^\+[1-9]\d{7,14}$/).optional()),
  VOLUNTEER_TEAM_EMAIL: optional.pipe(z.email().optional()),
  VOLUNTEER_TEAM_WHATSAPP: optional.pipe(z.string().regex(/^\+[1-9]\d{7,14}$/).optional()),
  MEMBER_TEAM_EMAIL: optional.pipe(z.email().optional()),
  MEMBER_TEAM_WHATSAPP: optional.pipe(z.string().regex(/^\+[1-9]\d{7,14}$/).optional()),
  CAMPUS_TEAM_EMAIL: optional.pipe(z.email().optional()),
  CAMPUS_TEAM_WHATSAPP: optional.pipe(z.string().regex(/^\+[1-9]\d{7,14}$/).optional()),
  CAREER_TEAM_EMAIL: optional.pipe(z.email().optional()),
  CAREER_TEAM_WHATSAPP: optional.pipe(z.string().regex(/^\+[1-9]\d{7,14}$/).optional()),
  DONATION_TEAM_EMAIL: optional.pipe(z.email().optional()),
  DONATION_TEAM_WHATSAPP: optional.pipe(z.string().regex(/^\+[1-9]\d{7,14}$/).optional()),
  AYUSH_TEAM_EMAIL: optional.pipe(z.email().optional()),
  AYUSH_TEAM_WHATSAPP: optional.pipe(z.string().regex(/^\+[1-9]\d{7,14}$/).optional()),
  VCL_TEAM_EMAIL: optional.pipe(z.email().optional()),
  VCL_TEAM_WHATSAPP: optional.pipe(z.string().regex(/^\+[1-9]\d{7,14}$/).optional()),
  YSC_TEAM_EMAIL: optional.pipe(z.email().optional()),
  YSC_TEAM_WHATSAPP: optional.pipe(z.string().regex(/^\+[1-9]\d{7,14}$/).optional()),
  YJ_TEAM_EMAIL: optional.pipe(z.email().optional()),
  YJ_TEAM_WHATSAPP: optional.pipe(z.string().regex(/^\+[1-9]\d{7,14}$/).optional()),
  ICOA_TEAM_EMAIL: optional.pipe(z.email().optional()),
  ICOA_TEAM_WHATSAPP: optional.pipe(z.string().regex(/^\+[1-9]\d{7,14}$/).optional()),
  AJO_TEAM_EMAIL: optional.pipe(z.email().optional()),
  AJO_TEAM_WHATSAPP: optional.pipe(z.string().regex(/^\+[1-9]\d{7,14}$/).optional()),
  TGMY_TEAM_EMAIL: optional.pipe(z.email().optional()),
  TGMY_TEAM_WHATSAPP: optional.pipe(z.string().regex(/^\+[1-9]\d{7,14}$/).optional()),
  KATHA_TEAM_EMAIL: optional.pipe(z.email().optional()),
  KATHA_TEAM_WHATSAPP: optional.pipe(z.string().regex(/^\+[1-9]\d{7,14}$/).optional()),
  AFF_TEAM_EMAIL: optional.pipe(z.email().optional()),
  AFF_TEAM_WHATSAPP: optional.pipe(z.string().regex(/^\+[1-9]\d{7,14}$/).optional()),
  AWARDS_TEAM_EMAIL: optional.pipe(z.email().optional()),
  AWARDS_TEAM_WHATSAPP: optional.pipe(z.string().regex(/^\+[1-9]\d{7,14}$/).optional()),
  CSR_TEAM_EMAIL: optional.pipe(z.email().optional()),
  CSR_TEAM_WHATSAPP: optional.pipe(z.string().regex(/^\+[1-9]\d{7,14}$/).optional()),
  // IHWE 2027 staff alerts (Exhibitor Sales, Visitor Services, …); falls back to FORM_NOTIFY_EMAIL until the IHWE queues are confirmed
  IHWE_TEAM_EMAIL: optional.pipe(z.email().optional()),
  IHWE_TEAM_WHATSAPP: optional.pipe(z.string().regex(/^\+[1-9]\d{7,14}$/).optional()),
  BOE_NOTIFICATIONS_ENABLED: z.enum(["true", "false"]).default("true").transform(value => value === "true"),
  BOE_STAFF_EMAIL: optional.pipe(z.email().optional()),
  BOE_STAFF_WHATSAPP: optional.pipe(z.string().regex(/^\+[1-9]\d{7,14}$/).optional()),
  IHEX_NOTIFICATIONS_ENABLED: z.enum(["true", "false"]).default("true").transform(value => value === "true"),
  IHEX_STAFF_EMAIL: optional.pipe(z.email().optional()),
  IHEX_STAFF_WHATSAPP: optional.pipe(z.string().regex(/^\+[1-9]\d{7,14}$/).optional()),
  PHWE_NOTIFICATIONS_ENABLED: z.enum(["true", "false"]).default("true").transform(value => value === "true"),
  PHWE_STAFF_EMAIL: optional.pipe(z.email().optional()),
  PHWE_STAFF_WHATSAPP: optional.pipe(z.string().regex(/^\+[1-9]\d{7,14}$/).optional()),
  // Meri Beti Mera Abhiman mission enquiries: acknowledgements and team alerts (src/secure/mbmaNotifications.ts).
  // The staff email falls back to FORM_NOTIFY_EMAIL until NGT confirms the mission recipients.
  MBMA_NOTIFICATIONS_ENABLED: z.enum(["true", "false"]).default("true").transform(value => value === "true"),
  MBMA_STAFF_EMAIL: optional.pipe(z.email().optional()),
  MBMA_STAFF_WHATSAPP: optional.pipe(z.string().regex(/^\+[1-9]\d{7,14}$/).optional()),
  // NGT Farms mission enquiries: acknowledgements and team alerts (src/secure/ngtFarmsNotifications.ts).
  // The staff email falls back to FORM_NOTIFY_EMAIL until NGT confirms the queue recipients.
  NGTF_NOTIFICATIONS_ENABLED: z.enum(["true", "false"]).default("true").transform(value => value === "true"),
  NGTF_STAFF_EMAIL: optional.pipe(z.email().optional()),
  NGTF_STAFF_WHATSAPP: optional.pipe(z.string().regex(/^\+[1-9]\d{7,14}$/).optional()),
  // Indian Folk & Tribal Art (ICA) enquiries: visitor acknowledgement and team alert emails (src/secure/icaNotifications.ts).
  // On by default like Aviral Ganga; mail still needs SMTP. The staff email falls back to FORM_NOTIFY_EMAIL.
  ICA_NOTIFICATIONS_ENABLED: z.enum(["true", "false"]).default("true").transform(value => value === "true"),
  ICA_STAFF_EMAIL: optional.pipe(z.email().optional()),
  ICA_STAFF_WHATSAPP: optional.pipe(z.string().regex(/^\+[1-9]\d{7,14}$/).optional()),
  CLINIC_DONATIONS_ENABLED: z.enum(["true", "false"]).default("false").transform(value => value === "true"),
  CLINIC_NOTIFICATIONS_ENABLED: z.enum(["true", "false"]).default("true").transform(value => value === "true"),
  ANN_SEWA_NOTIFICATIONS_ENABLED: z.enum(["true", "false"]).default("true").transform(value => value === "true"),
  ANN_SEWA_STAFF_EMAIL: optional.pipe(z.email().optional()),
  ANN_SEWA_STAFF_WHATSAPP: optional.pipe(z.string().regex(/^\+[1-9]\d{7,14}$/).optional()),
  // Blog (/blog): visitor acknowledgements, editorial alerts and lifecycle emails (src/secure/blogNotifications.ts). Email only;
  // the staff email falls back to FORM_NOTIFY_EMAIL, and the team template in Admin → Message Templates can name recipients.
  BLOG_NOTIFICATIONS_ENABLED: z.enum(["true", "false"]).default("true").transform(value => value === "true"),
  BLOG_STAFF_EMAIL: optional.pipe(z.email().optional()),
  BLOG_STAFF_WHATSAPP: optional.pipe(z.string().regex(/^\+[1-9]\d{7,14}$/).optional()),
  // Swachh & Swasth Bharat Sankalp: visitor acknowledgements and team alerts (src/secure/ssbsNotifications.ts). On by default
  // like ICA; mail still needs SMTP and WhatsApp needs OPUS_API_KEY. Team email falls back to FORM_NOTIFY_EMAIL, and the
  // team template in Admin → Message Templates can name its own recipients.
  SSBS_NOTIFICATIONS_ENABLED: z.enum(["true", "false"]).default("true").transform(value => value === "true"),
  SSBS_STAFF_EMAIL: optional.pipe(z.email().optional()),
  SSBS_STAFF_WHATSAPP: optional.pipe(z.string().regex(/^\+[1-9]\d{7,14}$/).optional()),
  // Bharat Development & Govt. Welfare Schemes Expo enquiries (src/secure/bdweNotifications.ts); staff email falls back to FORM_NOTIFY_EMAIL
  BDWE_NOTIFICATIONS_ENABLED: z.enum(["true", "false"]).default("true").transform(value => value === "true"),
  BDWE_STAFF_EMAIL: optional.pipe(z.email().optional()),
  BDWE_STAFF_WHATSAPP: optional.pipe(z.string().regex(/^\+[1-9]\d{7,14}$/).optional()),
  AM_REG_STAFF_EMAIL: optional.pipe(z.email().optional()),
  AM_ENQ_STAFF_EMAIL: optional.pipe(z.email().optional()),
  AM_REG_STAFF_WHATSAPP: optional.pipe(z.string().regex(/^\+[1-9]\d{7,14}$/).optional()),
  AM_ENQ_STAFF_WHATSAPP: optional.pipe(z.string().regex(/^\+[1-9]\d{7,14}$/).optional()),
  BKR_STAFF_EMAIL: optional.pipe(z.email().optional()),
  BKR_STAFF_WHATSAPP: optional.pipe(z.string().regex(/^\+[1-9]\d{7,14}$/).optional()),
  AG_NOTIFICATIONS_ENABLED: z.enum(["true", "false"]).default("true").transform(value => value === "true"),
  AG_STAFF_EMAIL: optional.pipe(z.email().optional()),
  AG_STAFF_WHATSAPP: optional.pipe(z.string().regex(/^\+[1-9]\d{7,14}$/).optional()),
  MEDIA360_API_BASE_URL: z.string().trim().url().refine(v => v.startsWith("https://"), "HTTPS required").default("https://omniapi.vruumcab.com/api/v1/public/v1"),
  MEDIA360_API_KEY: optional,
  PASSWORD_BREACH_URL: optional.pipe(z.url().optional()),
  // Optional clamd for virus-scanning uploaded PDFs. Empty: PDFs still get the structural check (fileScan.ts).
  // When set, an unreachable scanner refuses the upload.
  CLAMAV_HOST: optional,
  CLAMAV_PORT: z.coerce.number().int().min(1).max(65535).default(3310),
  MONGO_SOCKET_TIMEOUT_MS: z.coerce.number().int().min(1000).max(300_000).default(30_000),
  MONGO_MAX_POOL_SIZE: z.coerce.number().int().min(1).max(200).default(25),
  ADMIN_NOTIFICATION_TTL_DAYS: z.coerce.number().int().min(30).max(3650).default(180),
  CONSENT_REQUIRED: z.enum(["true", "false"]).default("false").transform(v => v === "true"),
  WEBHOOK_PAYLOAD_RETENTION_DAYS: z.coerce.number().int().min(1).max(3650).default(90),
  CLOUDINARY_NAME: optional,
  CLOUDINARY_API_KEY: optional,
  CLOUDINARY_API_SECRET: optional,
  MESSAGING_WEBHOOK_SECRET: optional,
  MESSAGING_WEBHOOK_VERIFY_TOKEN: optional,
  EMAIL_BOUNCE_WEBHOOK_SECRET: optional,
});

// Per-variable rules, reused by Admin → Settings → Keys & integrations (runtimeSettings.ts) so a value saved
// there passes exactly the same check as the same variable in .env.
export const envFieldSchemas = envFields.shape;

const schema = envFields.superRefine((value, ctx) => {
  function reject(path: string, message: string) {
    ctx.addIssue({ code: "custom", path: [path], message });
  }
  for (const field of ["TRUST_PROXY", "ADMIN_PROXY_IPS"] as const) {
    try { trustedProxies(value[field]); } catch { reject(field, "Use exact proxy addresses or CIDRs"); }
  }
  if (!value.CORS_ORIGINS.includes(value.ADMIN_ORIGIN)) reject("CORS_ORIGINS", "Include ADMIN_ORIGIN");
  if (!value.WEBSITE_URL) reject("WEBSITE_URL", "Configure the public website origin");
  if ((value.TURNSTILE_SECRET || value.TURNSTILE_INVISIBLE_SECRET) && !value.TURNSTILE_VERIFY_URL) {
    reject("TURNSTILE_VERIFY_URL", "Configure TURNSTILE_VERIFY_URL when Turnstile secret is set");
  }
  for (const name of ["TURNSTILE_VERIFY_URL", "PUBLIC_OTP_WHATSAPP_URL"] as const) {
    if (value[name] && new URL(value[name]).protocol !== "https:") reject(name, "HTTPS required");
  }
  if (value.DONATION_MIN_INR > value.DONATION_MAX_INR) reject("DONATION_MIN_INR", "Minimum exceeds maximum");
  if (value.RAZORPAY_API_ORIGIN && !value.RAZORPAY_API_ORIGIN.startsWith("https://")) reject("RAZORPAY_API_ORIGIN", "HTTPS required");
  if (value.NODE_ENV === "production" && (value.RAZORPAY_KEY_ID || value.RAZORPAY_KEY_SECRET || value.RAZORPAY_WEBHOOK_SECRET)
    && !(value.RAZORPAY_API_ORIGIN && value.RAZORPAY_KEY_ID && value.RAZORPAY_KEY_SECRET && value.RAZORPAY_WEBHOOK_SECRET)) reject("RAZORPAY_KEY_ID", "Configure all Razorpay values together");
  if (value.ACCESS_TOKEN_KEY === value.DATA_ENCRYPTION_KEY) reject("DATA_ENCRYPTION_KEY", "Use a separate key");
  if (value.PASSWORD_BREACH_URL && new URL(value.PASSWORD_BREACH_URL).protocol !== "https:") reject("PASSWORD_BREACH_URL", "HTTPS required");
  if (value.NODE_ENV === "production") {
    if (value.WEBSITE_URL && (!value.WEBSITE_URL.startsWith("https://") || /localhost|127\.0\.0\.1|\[::1\]/i.test(value.WEBSITE_URL))) reject("WEBSITE_URL", "Production requires an HTTPS public website origin");
    if (!value.COOKIE_SECURE || !value.COOKIE_NAME.startsWith("__Secure-")) reject("COOKIE_NAME", "Configure a Secure __Secure- cookie");
    if (value.CORS_ORIGINS.some(url => !url.startsWith("https://") || /localhost|127\.0\.0\.1|\[::1\]/i.test(url))) reject("CORS_ORIGINS", "Production requires HTTPS deployment origins");
    if (!value.SMTP_HOST || !value.SMTP_PORT || !value.SMTP_FROM || !value.SMTP_USER || !value.SMTP_PASS) reject("SMTP_HOST", "Configure SMTP");
    if (!value.PASSWORD_BREACH_URL) reject("PASSWORD_BREACH_URL", "Configure the HTTPS password breach prefix service");
    if (!value.TURNSTILE_SECRET) reject("TURNSTILE_SECRET", "TURNSTILE_SECRET is required in production to verify Cloudflare Turnstile bot-protection tokens");
    if (!value.CLAMAV_HOST) reject("CLAMAV_HOST", "CLAMAV_HOST is required in production to virus-scan uploaded PDFs with clamd");
    if (!value.CLOUDINARY_NAME) reject("CLOUDINARY_NAME", "CLOUDINARY_NAME is required in production to store and serve uploaded media");
    if (!value.CLOUDINARY_API_KEY) reject("CLOUDINARY_API_KEY", "CLOUDINARY_API_KEY is required in production to authenticate Cloudinary media uploads");
    if (!value.CLOUDINARY_API_SECRET) reject("CLOUDINARY_API_SECRET", "CLOUDINARY_API_SECRET is required in production to sign Cloudinary media uploads");
  }
}).transform(value => ({ ...value, LOG_LEVEL: value.LOG_LEVEL ?? defaultLogLevel(value.NODE_ENV) }));

export function loadConfig(env: NodeJS.ProcessEnv = process.env) {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    throw new Error("Invalid environment: " + parsed.error.issues.map(issue => issue.path.join(".") + " (" + issue.message + ")").join(", "));
  }
  return parsed.data;
}

export type Config = ReturnType<typeof loadConfig>;

/** Read the validated deployment origin instead of falling back to another installation. */
export function websiteOrigin(config: Pick<Config, "WEBSITE_URL">): string {
  if (!config.WEBSITE_URL) throw new Error("Configure WEBSITE_URL");
  return config.WEBSITE_URL;
}

export function trustedProxies(entries: string[]) {
  const addresses = new BlockList();
  for (const entry of entries) {
    const [address, prefix, extra] = entry.split("/");
    const family = isIP(address);
    if (!family || extra !== undefined) throw new Error("Invalid proxy address");
    const type = family === 4 ? "ipv4" : "ipv6";
    if (prefix === undefined) addresses.addAddress(address, type);
    else {
      if (!/^\d+$/.test(prefix) || Number(prefix) < 1 || Number(prefix) > (family === 4 ? 32 : 128)) throw new Error("Invalid proxy prefix");
      addresses.addSubnet(address, Number(prefix), type);
    }
  }
  return (address: string) => {
    const ip = address.toLowerCase().replace(/^::ffff:(?=\d+\.)/, "");
    const family = isIP(ip);
    return family ? addresses.check(ip, family === 4 ? "ipv4" : "ipv6") : false;
  };
}
