import { log } from "./log.ts";
import { Router, type Request, type RequestHandler, type Response } from "express";
import { ObjectId } from "mongodb";
import jwt from "jsonwebtoken";
import { z } from "zod";
import type { Config } from "./env.ts";
import { audit, challenges, live, roles, sessions, staff, type Session, type Staff } from "./store.ts";
import { compareSecret, enforcePassword, hashPassword, checkPassword, legacyHash, matchingStep, newTotp, packSecret, randomToken, sha256, unpackSecret } from "./crypto.ts";
import { HttpError, cookie, parse } from "./http.ts";
import { email, objectId, opaqueToken, text, totp } from "./validation.ts";
import { ip, limit } from "./rate.ts";
import { sendLetter } from "./mail.ts";
import { INVITE_HOURS, staffInviteLetter, staffResetLetter, staffSecurityAlertLetter } from "./staffEmails.ts";
import { siteSettings, type StepUpAction } from "./siteSettings.ts";

const minute = 60_000, hour = 60 * minute;
const passwordInput = z.string().min(1).max(128);
const codeInput = z.string().regex(/^(?:\d{6}|[A-Za-z0-9_-]{16})$/);
const empty = z.strictObject({});
const credential = (user: Staff) => user.credentialVersion ?? 0;
const credentialFilter = (version: number) => version ? version : { $in: [null, 0] };
const locked = (user: Staff) => user.status !== "Active" || (user.lockUntil?.getTime() ?? 0) > Date.now();
const inactive = () => new HttpError(401, "Invalid credentials");
const challengeError = () => new HttpError(401, "Verification required or expired");
const resetMessage = { message: "If the account exists, you will receive a reset code." };
/** Login reply when a new staff member types the emailed setup code into the password box. Kept in step with the admin login page. */
export const SETUP_CODE_MESSAGE = "This is your one-time setup code, not a password. Choose your password to continue.";
const refreshPath = "/api/v1/auth";

export const modules = ["staff", "role", "audit", "donation", "contact", "csr", "support", "volunteer", "member", "campus", "ayush", "ayushProvider", "ayushFinance", "tgmy", "tgmyFinance", "tgmyEnquiry", "tgmyUpdate", "kathaUpdate", "kathaHosting", "kathaSewa", "legacy", "settings", "media", "enquiry", "content", "seo", "career", "chatbot", "calling", "system", "whatsapp"] as const;
export const operations = ["read", "create", "update", "archive", "restore", "export", "manage"] as const;
export const permissions = modules.flatMap(module => operations.map(action => ({ _id: module + "." + action, key: module + "." + action, module, action, label: action })));
export type Permission = `${typeof modules[number]}.${typeof operations[number]}`;

type RoleLabel = { name?: string; slug?: string } | null | undefined;

async function activeRole(user: Staff) {
  return user.roleId ? roles().findOne({ _id: user.roleId, status: "ACTIVE", ...live }) : null;
}

export async function grants(user: Staff) {
  if (user.superAdmin) return permissions.map(permission => permission.key);
  return (await activeRole(user))?.permissionIds ?? [];
}

function safeAccount(user: Staff, permissionIds: string[], role: RoleLabel) {
  // Only a real super admin is labelled one; everyone else carries their own role (or "No role" when it is missing or inactive)
  const roleSlug = user.superAdmin ? "SUPER_ADMIN" : role?.slug ? role.slug.toUpperCase().replace(/[\s-]+/g, "_") : "NO_ROLE";
  const roleName = user.superAdmin ? "Super Admin" : role?.name || "No role";
  return {
    id: user._id.toHexString(),
    name: [user.first_name, user.last_name].filter(Boolean).join(" "),
    email: user.email, phone: user.mobile, avatarUrl: user.avatarUrl,
    userType: "INTERNAL", roleSlug, roleName, permissions: permissionIds,
  };
}

export function createAuth(config: Config) {
  const router = Router();
  const baseCookie = { httpOnly: true, sameSite: "strict" as const, secure: config.COOKIE_SECURE };
  const marker = config.COOKIE_NAME + "-presence";
  const accessKey = Buffer.from(config.ACCESS_TOKEN_KEY, "hex");
  const authOrigin: RequestHandler = (req, _res, next) => {
    if (req.get("Origin") !== config.ADMIN_ORIGIN) return next(new HttpError(403, "Request origin denied"));
    next();
  };
  const validateEmpty: RequestHandler = (req, _res, next) => {
    parse(empty, req.query);
    next();
  };
  router.use(validateEmpty);

  function setSession(res: Response, id: ObjectId, token: string) {
    res.cookie(config.COOKIE_NAME, id.toHexString() + "." + token, { ...baseCookie, path: refreshPath, maxAge: 7 * 24 * hour });
    res.cookie(marker, "1", { ...baseCookie, path: "/", maxAge: 12 * hour });
  }

  function clearSession(res: Response) {
    res.clearCookie(config.COOKIE_NAME, { ...baseCookie, path: refreshPath });
    res.clearCookie(marker, { ...baseCookie, path: "/" });
  }

  function readRefresh(req: Request) {
    const [id, secret, extra] = (cookie(req, config.COOKIE_NAME) ?? "").split(".");
    if (extra || !objectId.safeParse(id).success || !opaqueToken.safeParse(secret).success) throw challengeError();
    return [new ObjectId(id), sha256(secret)] as const;
  }

  async function sendAccess(res: Response, user: Staff, sid: ObjectId, backupCodes?: string[]) {
    const accessToken = jwt.sign({ sid: sid.toHexString() }, accessKey, {
      subject: user._id.toHexString(), algorithm: "HS256", expiresIn: 600, issuer: "ngt-staff", audience: "ngt-admin",
    });
    const role = user.superAdmin ? null : await activeRole(user);
    const granted = user.superAdmin ? permissions.map(permission => permission.key) : role?.permissionIds ?? [];
    res.json({ accessToken, admin: safeAccount(user, granted, role), ...(backupCodes && { backupCodes }) });
  }

  async function loadIdentity(req: Request, res: Response) {
    if (res.locals.actor) return true;
    const header = req.get("Authorization");
    if (!header?.startsWith("Bearer ")) return false;
    let token;
    try { token = jwt.verify(header.slice(7), accessKey, { algorithms: ["HS256"], issuer: "ngt-staff", audience: "ngt-admin" }); }
    catch { return false; }
    if (typeof token !== "object" || !objectId.safeParse(token.sub).success || !objectId.safeParse(token.sid).success) return false;
    const current = new Date();
    // session, staff member and role in one database round trip (every admin request makes this check)
    const [found] = await sessions().aggregate<Session & { user: Staff[]; role: { permissionIds?: string[]; name?: string; slug?: string }[] }>([
      { $match: { _id: new ObjectId(token.sid), staffId: new ObjectId(token.sub), revokedAt: { $exists: false }, idleUntil: { $gt: current }, expiresAt: { $gt: current } } },
      { $limit: 1 },
      { $lookup: { from: staff().collectionName, localField: "staffId", foreignField: "_id", as: "user", pipeline: [{ $match: live }, { $limit: 1 }] } },
      { $lookup: { from: roles().collectionName, localField: "user.roleId", foreignField: "_id", as: "role",
        pipeline: [{ $match: { status: "ACTIVE", ...live } }, { $limit: 1 }, { $project: { permissionIds: 1, name: 1, slug: 1 } }] } },
    ]).toArray();
    if (!found) return false;
    const { user: [user], role: [role], ...activeSession } = found;
    if (!user || locked(user) || !user.encryptedTotp || user.mustChangePassword || credential(user) !== activeSession.credentialVersion) return false;
    res.locals.actor = user;
    res.locals.session = activeSession;
    res.locals.role = user.superAdmin ? null : role ?? null;
    res.locals.permissions = user.superAdmin ? permissions.map(permission => permission.key) : user.roleId ? role?.permissionIds ?? [] : [];
    return true;
  }

  const authenticate: RequestHandler = async (req, res, next) => {
    if (!await loadIdentity(req, res)) throw challengeError();
    const user: Staff = res.locals.actor;
    if (!["GET", "HEAD", "OPTIONS"].includes(req.method)) await limit(req, "admin-write", user._id.toHexString(), 120, minute);
    next();
  };

  // fresh: true always asks for a recent authenticator code; an action name asks only while that switch is on in Settings → Security.
  function checkPermission(res: Response, permission: Permission) {
    if (!(res.locals.permissions as string[]).includes(permission)) throw new HttpError(403, "Permission denied");
  }

  function requirePermission(permission: Permission, fresh: boolean | StepUpAction = false): RequestHandler[] {
    return [authenticate, async (req, res, next) => {
      checkPermission(res, permission);
      const needsCode = typeof fresh === "string" ? (await siteSettings(config)).security[fresh] : fresh;
      if (needsCode && !(res.locals.session.freshUntil?.getTime() > Date.now())) throw new HttpError(403, "Fresh authenticator code required");
      if (permission.endsWith(".export")) await limit(req, "admin-export", res.locals.actor._id.toHexString(), 10, hour);
      next();
    }];
  }

  async function findChallenge(raw: string) {
    const doc = await challenges().findOne({ _id: sha256(raw), purpose: "login", usedAt: { $exists: false }, expiresAt: { $gt: new Date() } });
    if (!doc) throw challengeError();
    return doc;
  }

  async function makeChallenge(user: Staff, purpose: "login" | "reset" | "invite") {
    const token = randomToken();
    await challenges().insertOne({ _id: sha256(token), staffId: user._id, credentialVersion: credential(user),
      purpose, attempts: 0, expiresAt: new Date(Date.now() + (purpose === "login" ? 5 * minute : purpose === "invite" ? INVITE_HOURS * hour : 15 * minute)) });
    return token;
  }

  async function newPassword(password: string, user: Staff) {
    const lower = password.normalize("NFC").toLowerCase();
    const personal = [user.email, user.email.split("@")[0], user.first_name, user.last_name]
      .map(value => value?.normalize("NFC").toLowerCase()).filter(value => value?.length >= 3);
    if (personal.some(value => lower.includes(value))) throw new HttpError(400, "Password cannot contain your name or email");
    await enforcePassword(password, config.PASSWORD_BREACH_URL);
    return hashPassword(password);
  }

  router.post("/login", authOrigin, async (req, res) => {
    const { identifier, password, enrollmentToken } = parse(z.strictObject({ identifier: text(2, 254), password: passwordInput, enrollmentToken: opaqueToken.optional() }), req.body);
    const key = identifier.toLowerCase();
    await limit(req, "staff-login-ip", ip(req), 20, hour);
    await limit(req, "staff-login", ip(req) + ":" + key, 5, 15 * minute);
    const user = await staff().findOne({ ...live, $or: [{ email: key }, { username: identifier }, { employeeId: identifier }] });
    const valid = await checkPassword(password, user?.password ?? await dummyPassword).catch(() => false);
    // A new account's first credential is the emailed setup code, which belongs on the reset form. Only an unused,
    // unexpired reset code issued to this same account matches, so this reveals nothing the code holder could not
    // already do with it (they could reset the password directly).
    if (user && !valid && !locked(user) && user.mustChangePassword && opaqueToken.safeParse(password).success &&
      await challenges().findOne({ _id: sha256(password), staffId: user._id, purpose: { $in: ["invite", "reset"] }, usedAt: { $exists: false }, expiresAt: { $gt: new Date() } })) {
      throw new HttpError(409, SETUP_CODE_MESSAGE);
    }
    if (!user || !valid || locked(user)) {
      if (user && !locked(user)) {
        const retryLocks = [15, 30, 60, 1440];
        await staff().updateOne({ _id: user._id, password: user.password, status: "Active", $or: [{ lockUntil: null }, { lockUntil: { $lte: new Date() } }] }, [
          { $set: { loginFailures: { $add: [{ $ifNull: ["$loginFailures", 0] }, 1] } } },
          { $set: {
            lockUntil: { $cond: [{ $gte: ["$loginFailures", 5] },
              { $add: ["$$NOW", { $multiply: [minute, { $arrayElemAt: [retryLocks, { $min: [{ $ifNull: ["$lockLevel", 0] }, 3] }] }] }] },
              null] },
            lockLevel: { $cond: [{ $gte: ["$loginFailures", 5] }, { $min: [4, { $add: [{ $ifNull: ["$lockLevel", 0] }, 1] }] }, { $ifNull: ["$lockLevel", 0] }] },
            loginFailures: { $cond: [{ $gte: ["$loginFailures", 5] }, 0, "$loginFailures"] },
          } },
        ]);
      }
      await audit(req, "LOGIN_FAILED", "staff", user?._id.toHexString());
      throw inactive();
    }
    if (user.mustChangePassword) throw new HttpError(403, "Set your permanent password using password reset");
    const approved = user.enrollmentExpiresAt && user.enrollmentExpiresAt.getTime() > Date.now() &&
      enrollmentToken && user.enrollmentDigest && compareSecret(sha256(enrollmentToken), user.enrollmentDigest);
    if (!user.encryptedTotp && !user.selfEnrollment && !approved) {
      throw new HttpError(403, "Ask a super admin for an authenticator enrollment code");
    }
    if (!user.encryptedTotp && !user.selfEnrollment) {
      const consumed = await staff().updateOne({ _id: user._id, enrollmentDigest: user.enrollmentDigest,
        enrollmentExpiresAt: { $gt: new Date() } }, { $unset: { enrollmentDigest: "", enrollmentExpiresAt: "" } });
      if (!consumed.modifiedCount) throw challengeError();
      await audit(req, "TOTP_ENROLLMENT_CODE_USED", "staff", user._id.toHexString());
    }
    await staff().updateOne({ _id: user._id, password: user.password }, { $set: {
      loginFailures: 0, lockUntil: null, ...(legacyHash(user.password) ? { password: await hashPassword(password) } : {}),
    } });
    res.json({ challenge: await makeChallenge(user, "login"), enrollmentRequired: !user.encryptedTotp });
  });

  router.post("/setup-2fa", authOrigin, async (req, res) => {
    const { challenge } = parse(z.strictObject({ challenge: opaqueToken }), req.body);
    const pending = await findChallenge(challenge);
    const user = await staff().findOne({ _id: pending.staffId, ...live });
    if (!user || locked(user) || user.encryptedTotp || user.mustChangePassword || credential(user) !== pending.credentialVersion) throw challengeError();
    const context = pending._id;
    const generated = newTotp();
    const updated = await challenges().findOneAndUpdate({ _id: context, enrollment: { $exists: false }, usedAt: { $exists: false } },
      { $set: { enrollment: packSecret(generated, config.DATA_ENCRYPTION_KEY, context) } }, { returnDocument: "after" });
    const current = updated ?? await findChallenge(challenge);
    if (!current.enrollment) throw challengeError();
    const secret = unpackSecret(current.enrollment, config.DATA_ENCRYPTION_KEY, context);
    res.json({ secret, provisioningUri: "otpauth://totp/NamoGange:" + encodeURIComponent(user.email) + "?secret=" + secret + "&issuer=NamoGange&algorithm=SHA1&digits=6&period=30" });
  });

  router.post("/verify-2fa", authOrigin, async (req, res) => {
    const { challenge, code } = parse(z.strictObject({ challenge: opaqueToken, code: codeInput }), req.body);
    const now = new Date();
    const pending = await findChallenge(challenge);
    const attempt = await challenges().findOneAndUpdate({ _id: pending._id, usedAt: { $exists: false }, attempts: { $lt: 5 }, expiresAt: { $gt: now } },
      { $inc: { attempts: 1 } }, { returnDocument: "after" });
    if (!attempt) {
      res.setHeader("Retry-After", Math.max(1, Math.ceil((pending.expiresAt.getTime() - Date.now()) / 1000)));
      throw new HttpError(429, "Verification attempts exhausted");
    }
    const user = await staff().findOne({ _id: pending.staffId, ...live });
    if (!user || locked(user) || user.mustChangePassword || credential(user) !== pending.credentialVersion) throw challengeError();
    const context = user._id.toHexString();
    const setup = !user.encryptedTotp;
    const stored = user.encryptedTotp ?? attempt.enrollment;
    if (!stored) throw challengeError();
    const secret = unpackSecret(stored, config.DATA_ENCRYPTION_KEY, setup ? pending._id : context);
    const step = /^\d{6}$/.test(code) ? matchingStep(secret, code) : undefined;
    const backupCodes = setup ? Array.from({ length: 10 }, () => randomToken().slice(0, 16)) : undefined;
    const recoveryHash = sha256(code);
    if (step === undefined && (setup || !user.backupDigests?.some(digest => compareSecret(digest, recoveryHash)))) {
      await audit(req, "TOTP_FAILED", "staff", context);
      throw challengeError();
    }
    const consumed = await challenges().updateOne({ _id: pending._id, usedAt: { $exists: false } }, { $set: { usedAt: now } });
    if (!consumed.modifiedCount) throw challengeError();
    const device = sha256((req.get("User-Agent") ?? "") + "|" + ip(req));
    const updated = await staff().findOneAndUpdate({
      _id: user._id, ...live, status: "Active", credentialVersion: credentialFilter(credential(user)),
      ...(step !== undefined ? { $or: [{ lastTotpStep: { $lt: step } }, { lastTotpStep: { $exists: false } }] } : { backupDigests: recoveryHash }),
      ...(setup ? { encryptedTotp: { $exists: false } } : { encryptedTotp: user.encryptedTotp }),
    }, {
      $set: { lastLoginAt: now, lastDevice: device, lockLevel: 0, ...(step !== undefined ? { lastTotpStep: step } : {}),
        ...(setup ? { encryptedTotp: packSecret(secret, config.DATA_ENCRYPTION_KEY, context), backupDigests: backupCodes!.map(sha256) } : {}) },
      ...(setup ? { $unset: { selfEnrollment: "" } } : {}),
      ...(step === undefined ? { $pull: { backupDigests: recoveryHash } } : {}),
    }, { returnDocument: "after" });
    if (!updated) throw challengeError();
    res.locals.actor = updated;
    const refresh = randomToken();
    const id = new ObjectId();
    await sessions().insertOne({ _id: id, staffId: user._id, credentialVersion: credential(user), digest: sha256(refresh),
      createdAt: now, expiresAt: new Date(now.getTime() + 7 * 24 * hour), idleUntil: new Date(now.getTime() + 12 * hour) });
    await audit(req, setup ? "TOTP_ENROLLED" : "LOGIN", "staff", context);
    if (setup || user.lastDevice !== device) await sendLetter(config, user.email, staffSecurityAlertLetter(user.first_name, setup ? "enrolled" : "new-device", config.ADMIN_ORIGIN)).catch(() => {
      log.warn({ event: "login_alert_unavailable", userId: context });
    });
    setSession(res, id, refresh);
    await sendAccess(res, updated, id, backupCodes);
  });

  router.post("/refresh", authOrigin, async (req, res) => {
    parse(empty, req.body ?? {});
    const [id, digest] = readRefresh(req);
    await limit(req, "staff-refresh", id.toHexString(), 30, 15 * minute);
    const now = new Date();
    const current = await sessions().findOne({ _id: id, revokedAt: { $exists: false }, expiresAt: { $gt: now }, idleUntil: { $gt: now } });
    if (!current) { clearSession(res); throw challengeError(); }
    const user = await staff().findOne({ _id: current.staffId, ...live });
    if (!user || locked(user) || credential(user) !== current.credentialVersion || !user.encryptedTotp || user.mustChangePassword) { clearSession(res); throw challengeError(); }
    const refresh = randomToken();
    const changed = await sessions().updateOne({ _id: id, digest, revokedAt: { $exists: false } },
      { $set: { digest: sha256(refresh), idleUntil: new Date(Math.min(current.expiresAt.getTime(), now.getTime() + 12 * hour)) }, $push: { consumedDigests: digest } });
    if (!changed.modifiedCount) {
      await sessions().updateOne({ _id: id, consumedDigests: digest }, { $set: { revokedAt: now } });
      clearSession(res);
      throw challengeError();
    }
    setSession(res, id, refresh);
    await sendAccess(res, user, id);
  });

  router.post("/logout", authOrigin, async (req, res) => {
    parse(empty, req.body ?? {});
    const [id, digest] = readRefresh(req);
    await sessions().updateOne({ _id: id, digest }, { $set: { revokedAt: new Date() } });
    clearSession(res);
    res.sendStatus(204);
  });

  router.get("/me", authenticate, (_req, res) => {
    res.json({ user: safeAccount(res.locals.actor, res.locals.permissions, res.locals.role) });
  });

  router.get("/sessions", authenticate, async (_req, res) => {
    const result = await sessions().find({ staffId: res.locals.actor._id, expiresAt: { $gt: new Date() }, revokedAt: { $exists: false } }).limit(100).toArray();
    res.json(result.map(session => ({ id: session._id, createdAt: session.createdAt, expiresAt: session.expiresAt, current: session._id.equals(res.locals.session._id) })));
  });

  router.delete("/sessions/:id", authOrigin, authenticate, async (req, res) => {
    const { id } = parse(z.strictObject({ id: objectId }), req.params);
    await sessions().updateOne({ _id: new ObjectId(id), staffId: res.locals.actor._id }, { $set: { revokedAt: new Date() } });
    await audit(req, "SESSION_REVOKED", "staff_session", id);
    if (res.locals.session._id.equals(id)) clearSession(res);
    res.sendStatus(204);
  });

  router.post("/step-up", authOrigin, authenticate, async (req, res) => {
    const { code } = parse(z.strictObject({ code: totp }), req.body);
    const user: Staff = res.locals.actor;
    const id = user._id.toHexString();
    await limit(req, "staff-step-up", id, 5, 5 * minute);
    const step = matchingStep(unpackSecret(user.encryptedTotp!, config.DATA_ENCRYPTION_KEY, id), code);
    if (step === undefined || !(await staff().updateOne({ _id: user._id, encryptedTotp: user.encryptedTotp,
      $or: [{ lastTotpStep: { $lt: step } }, { lastTotpStep: { $exists: false } }],
    }, { $set: { lastTotpStep: step } })).modifiedCount) throw challengeError();
    await sessions().updateOne({ _id: res.locals.session._id, revokedAt: { $exists: false } }, { $set: { freshUntil: new Date(Date.now() + 5 * minute) } });
    await audit(req, "STEP_UP", "staff", id);
    res.sendStatus(204);
  });

  router.post("/forgot-password", authOrigin, async (req, res) => {
    const { email: address } = parse(z.strictObject({ email }), req.body);
    await limit(req, "staff-forgot", ip(req) + ":" + address, 3, hour);
    if (!config.SMTP_HOST || !config.SMTP_FROM) throw new HttpError(503, "Password reset email is not configured");
    const user = await staff().findOne({ email: address, ...live, status: "Active" });
    // The reply is the same whether or not the account exists, so this form cannot be used to find staff emails.
    if (user?.mustChangePassword) {
      // Never activated: a new member gets a fresh setup (invitation) email, not a password reset.
      const code = await makeChallenge(user, "invite");
      const role = user.roleId ? await roles().findOne({ _id: user.roleId }) : null;
      await sendLetter(config, user.email, staffInviteLetter({ name: [user.first_name, user.last_name].filter(Boolean).join(" "), email: user.email,
        employeeId: user.employeeId ?? user.username, roleName: user.superAdmin ? "Super Admin" : role?.name ?? "Staff", code, hours: INVITE_HOURS }, config.ADMIN_ORIGIN)).catch(() => {
        log.warn({ event: "staff_invite_email_unavailable", userId: user._id });
      });
    } else if (user) {
      const code = await makeChallenge(user, "reset");
      await sendLetter(config, user.email, staffResetLetter(user.first_name, code, 15, config.ADMIN_ORIGIN, user.email)).catch(() => {
        log.warn({ event: "password_reset_email_unavailable" });
      });
    }
    res.json(resetMessage);
  });

  /** Spends a one-time setup or reset code and sets the password. `newAccount` limits it to accounts that never signed in. */
  async function useCode(req: Request, res: Response, newAccount: boolean) {
    const { code, newPassword: password } = parse(z.strictObject({ code: opaqueToken, newPassword: passwordInput }), req.body);
    const id = sha256(code);
    const challenge = await challenges().findOne({ _id: id, purpose: { $in: ["reset", "invite"] }, expiresAt: { $gt: new Date() }, usedAt: { $exists: false } });
    const user = challenge && await staff().findOne({ _id: challenge.staffId, ...live, status: "Active" });
    if (!challenge || !user || credential(user) !== challenge.credentialVersion) throw challengeError();
    if (newAccount && !user.mustChangePassword) throw new HttpError(409, "This account is already set up. Use Forgot password? on the sign-in page.");
    const hashed = await newPassword(password, user);
    if (!(await challenges().updateOne({ _id: id, usedAt: { $exists: false } }, { $set: { usedAt: new Date() } })).modifiedCount) throw challengeError();
    if (!(await staff().updateOne({ _id: user._id, credentialVersion: credentialFilter(credential(user)) },
      { $set: { password: hashed, mustChangePassword: false, loginFailures: 0, lockLevel: 0, lockUntil: null }, $inc: { credentialVersion: 1 } })).modifiedCount) throw challengeError();
    await sessions().updateMany({ staffId: user._id }, { $set: { revokedAt: new Date() } });
    res.locals.actor = user;
    await audit(req, user.mustChangePassword ? "ACCOUNT_ACTIVATED" : "PASSWORD_RESET", "staff", user._id.toHexString());
    clearSession(res);
    res.sendStatus(204);
  }

  router.post("/activate", authOrigin, (req, res) => useCode(req, res, true));
  router.post("/reset-password", authOrigin, (req, res) => useCode(req, res, false));

  router.post("/change-password", authOrigin, authenticate, async (req, res) => {
    const input = parse(z.strictObject({ currentPassword: passwordInput, newPassword: passwordInput }), req.body);
    const user: Staff = res.locals.actor;
    if (!await checkPassword(input.currentPassword, user.password)) throw inactive();
    const hashed = await newPassword(input.newPassword, user);
    const updated = await staff().updateOne({ _id: user._id, password: user.password }, { $set: { password: hashed }, $inc: { credentialVersion: 1 } });
    if (!updated.modifiedCount) throw challengeError();
    await sessions().updateMany({ staffId: user._id }, { $set: { revokedAt: new Date() } });
    await audit(req, "PASSWORD_CHANGED", "staff", user._id.toHexString());
    clearSession(res);
    res.sendStatus(204);
  });
  return { router, authenticate, requirePermission, checkPermission, authOrigin, loadIdentity };
}

const dummyPassword = hashPassword(randomToken());
