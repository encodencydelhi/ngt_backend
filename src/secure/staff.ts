import { log } from "./log.ts";
import { Router } from "express";
import { ObjectId } from "mongodb";
import { z } from "zod";
import type { Config } from "./env.ts";
import { permissions, type createAuth } from "./auth.ts";
import { hashPassword, randomToken, sha256 } from "./crypto.ts";
import { HttpError, parse } from "./http.ts";
import { audit, audits, challenges, live, roles, sessions, staff, type Role, type Staff } from "./store.ts";
import { email, mobile, name, objectId, pagination, text } from "./validation.ts";
import { sendLetter } from "./mail.ts";
import { INVITE_HOURS, staffEnrollmentLetter, staffInviteLetter, staffTotpResetLetter } from "./staffEmails.ts";

const version = z.number().int().nonnegative();
const empty = z.strictObject({});
const optionalDescription = text(0, 500).optional();
const listQuery = z.strictObject({ id: objectId.optional(), archived: z.enum(["true", "false"]).default("false"), ...pagination, limit: pagination.limit.default(100) });
const ids = new Set(permissions.map(permission => permission.key));
const permissionIds = z.array(z.string().max(80).refine(key => ids.has(key))).max(ids.size);
const staffInput = z.strictObject({ name, email, phone: mobile, employeeId: text(1, 50), roleId: objectId, avatarUrl: z.literal("").optional() });
const idParam = z.strictObject({ id: objectId });

export function staffView(user: Staff) {
  return {
    _id: user._id, name: [user.first_name, user.last_name].filter(Boolean).join(" "),
    email: user.email, phone: user.mobile, employeeId: user.employeeId, roleId: user.roleId,
    avatarUrl: user.avatarUrl, status: user.status.toUpperCase(), roleName: user.superAdmin ? "Super Admin" : undefined,
    lockUntil: user.lockUntil, lastLoginAt: user.lastLoginAt, isEmailVerified: Boolean(user.encryptedTotp),
    createdAt: user.createdAt ?? user._id.getTimestamp(), version: user.version ?? 0, deletedAt: user.deletedAt,
  };
}

function roleView(role: Role) {
  return { _id: role._id, name: role.name, slug: role.slug, description: role.description,
    permissionIds: role.permissionIds, permissions: permissions.filter(permission => role.permissionIds.includes(permission.key)),
    isSystem: false, status: role.status, createdAt: role.createdAt, version: role.version ?? 0, deletedAt: role.deletedAt };
}

export function createStaffRouter(config: Config, auth: ReturnType<typeof createAuth>) {
  const { requirePermission: permit } = auth;
  const router = Router();
  const badId = () => new HttpError(404, "Record not found");
  const conflict = () => new HttpError(409, "Record changed. Reload and try again.");
  router.use(["/users/admin/staff", "/roles/admin", "/audit/admin", "/activity-logs"], (req, _res, next) => {
    if (req.method !== "GET" && req.method !== "HEAD") parse(empty, req.query);
    next();
  });

  async function eligibleRole(id: string, available: string[]) {
    const role = await roles().findOne({ _id: new ObjectId(id), status: "ACTIVE", ...live });
    if (!role || role.permissionIds.some(permission => !available.includes(permission))) throw new HttpError(403, "Role cannot be assigned");
    return role;
  }

  router.get("/users/admin/staff", ...permit("staff.read"), async (req, res) => {
    const query = parse(listQuery, req.query);
    const result = await staff().find({ deletedAt: query.archived === "true" ? { $type: "date" } : null, ...(query.id && { _id: new ObjectId(query.id) }) })
      .sort({ _id: -1 }).skip((query.page - 1) * query.limit).limit(query.limit).toArray();
    const roleIds = result.flatMap(user => user.roleId ? [user.roleId] : []);
    const roleNames = new Map((await roles().find({ _id: { $in: roleIds } }).toArray()).map(role => [role._id.toHexString(), role.name]));
    res.json(result.map(user => ({ ...staffView(user), roleName: user.superAdmin ? "Super Admin" : user.roleId ? roleNames.get(user.roleId.toHexString()) : undefined })));
  });

  router.post("/users/admin/staff", ...permit("staff.create", true), async (req, res) => {
    const input = parse(staffInput, req.body);
    if (!config.SMTP_HOST || !config.SMTP_FROM) throw new HttpError(503, "Staff invitation email is not configured");
    const actor: Staff = res.locals.actor;
    const role = await eligibleRole(input.roleId, res.locals.permissions);
    if (await staff().findOne({ $or: [{ email: input.email }, { username: input.employeeId }, { mobile: input.phone }] })) throw conflict();
    const password = randomToken();
    const [first, ...remaining] = input.name.split(" ");
    const now = new Date();
    const record: Staff = { _id: new ObjectId(), first_name: first, last_name: remaining.join(" "), email: input.email, username: input.employeeId,
      mobile: input.phone, employeeId: input.employeeId, roleId: role._id, password: await hashPassword(password), status: "Active", selfEnrollment: true, mustChangePassword: true,
      version: 0, createdAt: now, updatedAt: now, createdBy: actor._id, updatedBy: actor._id, deletedAt: null };
    try { await staff().insertOne(record); }
    catch (error) {
      if (typeof error === "object" && error && "code" in error && error.code === 11000) throw conflict();
      throw error;
    }
    const view = staffView(record);
    await audit(req, "STAFF_INVITED", "staff", record._id.toHexString(), undefined, view);
    const setupCode = randomToken();
    await challenges().insertOne({ _id: sha256(setupCode), staffId: record._id, credentialVersion: 0, attempts: 0, purpose: "invite",
      expiresAt: new Date(Date.now() + INVITE_HOURS * 60 * 60_000) });
    try {
      await sendLetter(config, record.email, staffInviteLetter({ name: input.name, email: record.email, employeeId: input.employeeId,
        roleName: role.name, code: setupCode, hours: INVITE_HOURS }, config.ADMIN_ORIGIN));
      res.status(201).json({ user: view, invitationSent: true });
    } catch {
      log.warn({ event: "staff_invite_email_unavailable", userId: record._id });
      res.status(201).json({ user: view, invitationSent: false });
    }
  });

  async function staffChange(req: Parameters<typeof audit>[0], actor: Staff, available: string[], expected: number,
    action: string, changes: Partial<Staff>, unset: Record<string, ""> = {}, options: { archived?: boolean; preventSelf?: boolean; resetSessions?: boolean } = {}) {
    const { id } = parse(idParam, req.params);
    const existing = await staff().findOne({ _id: new ObjectId(id), deletedAt: options.archived ? { $type: "date" } : null });
    if (!existing) throw badId();
    if (existing.superAdmin) throw new HttpError(403, "The bootstrap super admin is protected");
    if (options.preventSelf && actor._id.equals(existing._id)) throw new HttpError(403, "Cannot change your own access");
    if (existing.roleId && !actor.superAdmin) await eligibleRole(existing.roleId.toHexString(), available);
    const next = await staff().findOneAndUpdate({ _id: existing._id, version: expected ? expected : { $in: [null, 0] }, deletedAt: existing.deletedAt ?? null }, {
      $set: { ...changes, updatedAt: new Date(), updatedBy: actor._id },
      $inc: { version: 1, ...(options.resetSessions ? { credentialVersion: 1 } : {}) },
      ...(Object.keys(unset).length ? { $unset: unset } : {}),
    }, { returnDocument: "after" });
    if (!next) throw conflict();
    if (options.resetSessions) await sessions().updateMany({ staffId: existing._id }, { $set: { revokedAt: new Date() } });
    await audit(req, action, "staff", id, staffView(existing), staffView(next));
    return next;
  }

  router.patch("/users/admin/staff/:id", ...permit("staff.update", true), async (req, res) => {
    const input = parse(staffInput.extend({ version }), req.body);
    const [first, ...remaining] = input.name.split(" ");
    const actor: Staff = res.locals.actor;
    const target = await staff().findOne({ _id: new ObjectId(parse(idParam, req.params).id), ...live });
    if (!target) throw badId();
    const changesRole = target.roleId?.toHexString() !== input.roleId;
    if (changesRole && !(res.locals.permissions as string[]).includes("staff.manage")) throw new HttpError(403, "Role management permission required");
    const role = await eligibleRole(input.roleId, res.locals.permissions);
    res.json(staffView(await staffChange(req, actor, res.locals.permissions, input.version, "STAFF_UPDATED", { first_name: first, last_name: remaining.join(" "),
      email: input.email, mobile: input.phone, employeeId: input.employeeId, roleId: role._id }, {}, { preventSelf: changesRole, resetSessions: changesRole || target.email !== input.email })));
  });

  router.patch("/users/admin/staff/:id/status", ...permit("staff.manage", true), async (req, res) => {
    const input = parse(z.strictObject({ status: z.enum(["ACTIVE", "INACTIVE", "LOCKED"]), version }), req.body);
    const status = { ACTIVE: "Active", INACTIVE: "Inactive", LOCKED: "Locked" } as const;
    res.json(staffView(await staffChange(req, res.locals.actor, res.locals.permissions, input.version, "STAFF_STATUS", { status: status[input.status] }, {}, { preventSelf: true, resetSessions: true })));
  });

  router.patch("/users/admin/staff/:id/role", ...permit("staff.manage", true), async (req, res) => {
    const input = parse(z.strictObject({ roleId: objectId, version }), req.body);
    const role = await eligibleRole(input.roleId, res.locals.permissions);
    res.json(staffView(await staffChange(req, res.locals.actor, res.locals.permissions, input.version, "STAFF_ROLE", { roleId: role._id }, {}, { preventSelf: true, resetSessions: true })));
  });

  router.post("/users/admin/staff/:id/unlock", ...permit("staff.manage", true), async (req, res) => {
    if (!res.locals.actor.superAdmin) throw new HttpError(403, "Super admin required");
    const input = parse(z.strictObject({ version }), req.body);
    res.json(staffView(await staffChange(req, res.locals.actor, res.locals.permissions, input.version, "STAFF_UNLOCKED",
      { status: "Active", lockUntil: null, loginFailures: 0, lockLevel: 0 })));
  });

  router.post("/users/admin/staff/:id/2fa/enrollment", ...permit("staff.manage", true), async (req, res) => {
    if (!res.locals.actor.superAdmin) throw new HttpError(403, "Super admin required");
    const input = parse(z.strictObject({ version }), req.body);
    const code = randomToken();
    const member = await staffChange(req, res.locals.actor, res.locals.permissions, input.version, "TOTP_ENROLLMENT_ISSUED", {
      enrollmentDigest: sha256(code), enrollmentExpiresAt: new Date(Date.now() + 15 * 60_000),
    }, {}, { preventSelf: true });
    await sendLetter(config, member.email, staffEnrollmentLetter(member.first_name, code, config.ADMIN_ORIGIN))
      .catch(() => { throw new HttpError(503, "Enrollment email could not be delivered"); });
    res.sendStatus(204);
  });

  router.post("/users/admin/staff/:id/2fa/reset", ...permit("staff.manage", true), async (req, res) => {
    if (!res.locals.actor.superAdmin) throw new HttpError(403, "Super admin required");
    const input = parse(z.strictObject({ version }), req.body);
    const member = await staffChange(req, res.locals.actor, res.locals.permissions, input.version, "TOTP_RESET", {},
      { encryptedTotp: "", lastTotpStep: "", backupDigests: "" }, { preventSelf: true, resetSessions: true });
    await sendLetter(config, member.email, staffTotpResetLetter(member.first_name, config.ADMIN_ORIGIN)).catch(() => {
      log.warn({ event: "totp_alert_unavailable", userId: member._id });
    });
    res.sendStatus(204);
  });

  // Archiving is a staff change like any other: it always asks for a fresh authenticator code. Nothing is hard-deleted.
  router.delete("/users/admin/staff/:id", ...permit("staff.archive", true), async (req, res) => {
    const input = parse(z.strictObject({ version }), req.body);
    await staffChange(req, res.locals.actor, res.locals.permissions, input.version, "STAFF_ARCHIVED",
      { deletedAt: new Date(), deletedBy: res.locals.actor._id }, {}, { preventSelf: true, resetSessions: true });
    res.json({ deleted: true });
  });

  router.post("/users/admin/staff/:id/restore", ...permit("staff.restore", true), async (req, res) => {
    const input = parse(z.strictObject({ version }), req.body);
    res.json(staffView(await staffChange(req, res.locals.actor, res.locals.permissions, input.version, "STAFF_RESTORED",
      { deletedAt: null, deletedBy: null, status: "Inactive" }, {}, { archived: true })));
  });

  router.get("/roles/admin", ...permit("role.read"), async (req, res) => {
    const query = parse(listQuery, req.query);
    const result = await roles().find({ deletedAt: query.archived === "true" ? { $type: "date" } : null, ...(query.id && { _id: new ObjectId(query.id) }) })
      .sort({ _id: -1 }).skip((query.page - 1) * query.limit).limit(query.limit).toArray();
    res.json(result.map(roleView));
  });

  router.get("/roles/admin/permissions", ...permit("role.read"), (req, res) => {
    parse(empty, req.query);
    res.json(permissions.filter(permission => res.locals.permissions.includes(permission.key)));
  });

  function checkGrant(allowed: string[], desired: string[]) {
    if (desired.some(key => !allowed.includes(key))) throw new HttpError(403, "Permission cannot be granted");
    return [...new Set(desired)];
  }

  router.post("/roles/admin", ...permit("role.manage", true), async (req, res) => {
    const input = parse(z.strictObject({ name: text(2, 80), slug: text(2, 50).pipe(z.string().regex(/^[A-Za-z][A-Za-z0-9_-]+$/)),
      permissionIds, description: optionalDescription }), req.body);
    if (/^super[_-]?admin$/i.test(input.slug)) throw new HttpError(400, "Reserved role name");
    const role: Role = { ...input, slug: input.slug.toUpperCase(), permissionIds: checkGrant(res.locals.permissions, input.permissionIds),
      _id: new ObjectId(), status: "ACTIVE", version: 0, createdAt: new Date(), updatedAt: new Date(), createdBy: res.locals.actor._id, updatedBy: res.locals.actor._id, deletedAt: null };
    try { await roles().insertOne(role); }
    catch (error) {
      if (typeof error === "object" && error && "code" in error && error.code === 11000) throw conflict();
      throw error;
    }
    const view = roleView(role);
    await audit(req, "ROLE_CREATED", "role", role._id.toHexString(), undefined, view);
    res.status(201).json(view);
  });

  const roleChange = (operation: "update" | "archive" | "restore") => async (req: Parameters<typeof audit>[0], res: NonNullable<Parameters<typeof audit>[0]["res"]>) => {
    const { id } = parse(idParam, req.params);
    const input = parse(z.strictObject({ version, ...(operation === "update" ? {
      name: text(2, 80).optional(), description: optionalDescription, permissionIds: permissionIds.optional(), status: z.enum(["ACTIVE", "INACTIVE"]).optional(),
    } : {}) }), req.body);
    const record = await roles().findOne({ _id: new ObjectId(id), deletedAt: operation === "restore" ? { $type: "date" } : null });
    if (!record) throw badId();
    const actor: Staff = res.locals.actor;
    if (actor.roleId?.equals(record._id)) throw new HttpError(403, "Cannot change your own role");
    checkGrant(res.locals.permissions, record.permissionIds);
    const changed = "permissionIds" in input && Array.isArray(input.permissionIds) ? checkGrant(res.locals.permissions, input.permissionIds) : record.permissionIds;
    const result = await roles().findOneAndUpdate({ _id: record._id, version: input.version }, { $inc: { version: 1 },
      $set: { ...(typeof input.name === "string" && { name: input.name }), ...(typeof input.description === "string" && { description: input.description }),
        ...(input.status === "ACTIVE" || input.status === "INACTIVE" ? { status: input.status } : {}),
        ...(operation === "archive" && { deletedAt: new Date(), deletedBy: actor._id, status: "INACTIVE" }),
        ...(operation === "restore" && { deletedAt: null, deletedBy: null }),
        permissionIds: changed, updatedAt: new Date(), updatedBy: actor._id },
    }, { returnDocument: "after" });
    if (!result) throw conflict();
    await audit(req, "ROLE_" + operation.toUpperCase(), "role", id, roleView(record), roleView(result));
    if (operation === "archive") res.sendStatus(204); else res.json(roleView(result));
  };
  router.put("/roles/admin/:id", ...permit("role.manage", true), roleChange("update"));
  router.delete("/roles/admin/:id", ...permit("role.archive", true), roleChange("archive"));
  router.post("/roles/admin/:id/restore", ...permit("role.restore", true), roleChange("restore"));

  router.get("/audit/admin", ...permit("audit.read"), async (req, res) => {
    const input = parse(z.strictObject({ ...pagination, entityType: text(1, 60).optional(), action: text(1, 80).optional(),
      from: z.iso.date().optional(), to: z.iso.date().optional() }), req.query);
    const at = { ...(input.from && { $gte: new Date(input.from) }), ...(input.to && { $lt: new Date(new Date(input.to).getTime() + 86_400_000) }) };
    const result = await audits().find({ ...(input.entityType && { entityType: input.entityType }), ...(input.action && { action: input.action }),
      ...(Object.keys(at).length && { at }) }).sort({ at: -1 }).skip((input.page - 1) * input.limit).limit(input.limit).toArray();
    res.json(result.map(({ _id, userId, actorName, action, entityType, entityId, ip, at, before, after }) =>
      ({ _id, userId, actorName, action, entityType, entityId, ip, at, before, after })));
  });
  router.get("/activity-logs", ...permit("audit.read"), async (req, res) => {
    const input = parse(z.strictObject({ ...pagination, id: objectId.optional(), q: text(1, 100).optional(), user: text(1, 100).optional(),
      module: text(1, 60).optional(), action: text(1, 80).optional(), status: z.enum(["Success", "Failed"]).optional(),
      from: z.iso.date().optional(), to: z.iso.date().optional() }), req.query);
    const at = { ...(input.from && { $gte: new Date(input.from) }), ...(input.to && { $lt: new Date(new Date(input.to).getTime() + 86_400_000) }) };
    const failure = /FAILED$/;
    const query = { ...(input.id && { _id: new ObjectId(input.id) }), ...(input.user && { actorName: input.user }), ...(input.module && { entityType: input.module }),
      ...(input.action && { action: input.action }),
      ...(input.status && !input.action && { action: input.status === "Failed" ? failure : { $not: failure } }),
      ...(Object.keys(at).length && { at }),
      ...(input.q && { $or: [{ actorName: input.q }, { entityType: input.q }, { action: input.q }, { entityId: input.q }] }),
    };
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const [records, total, todayCount, created, updated, deleted, logins, failed, users, modules, actions] = await Promise.all([
      audits().find(query).sort({ at: -1 }).skip((input.page - 1) * input.limit).limit(input.limit).toArray(),
      audits().countDocuments(query), audits().countDocuments({ at: { $gte: today } }),
      audits().countDocuments({ action: /CREATED$|INVITED$/ }), audits().countDocuments({ action: /UPDATED$|UPDATE$/ }),
      audits().countDocuments({ action: /ARCHIVED$|ARCHIVE$/ }), audits().countDocuments({ action: "LOGIN" }),
      audits().countDocuments({ action: failure }), audits().distinct("actorName"), audits().distinct("entityType"), audits().distinct("action"),
    ]);
    res.json({ total, page: input.page, pages: Math.ceil(total / input.limit), stats: { total, today: todayCount, created, updated, deleted, logins, failed },
      filters: { users, modules, actions }, items: records.map(item => ({
        _id: item._id, userId: item.userId, userName: item.actorName, action: item.action, module: item.entityType,
        url: "", method: "", apiPath: "", ip: item.ip, status: failure.test(item.action) ? "Failed" : "Success",
        statusCode: failure.test(item.action) ? 401 : 200, details: item.action, entityId: item.entityId, createdAt: item.at,
        changes: item.before || item.after ? [{ entity: item.entityType, entityId: item.entityId,
          operation: item.before ? "updated" : "created", before: item.before, after: item.after }] : [],
      })),
    });
  });
  router.get("/audit/admin/actions", ...permit("audit.read"), async (req, res) => { parse(empty, req.query); res.json(await audits().distinct("action")); });
  router.get("/audit/admin/entity-types", ...permit("audit.read"), async (req, res) => { parse(empty, req.query); res.json(await audits().distinct("entityType")); });
  return router;
}
