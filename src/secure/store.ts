import mongoose from "mongoose";
import { ObjectId } from "mongodb";
import type { Request } from "express";
import { whatsAppTemplatesIndexes } from "./whatsappTemplates.ts";
import { emailTemplatesIndexes } from "./whatsappTemplates/store.ts";

interface Versioned {
  version?: number | null;
  createdAt: Date;
  updatedAt?: Date;
  createdBy?: ObjectId;
  updatedBy?: ObjectId;
  deletedAt?: Date | null;
  deletedBy?: ObjectId | null;
}
export interface Staff extends Versioned {
  _id: ObjectId;
  email: string;
  username: string;
  mobile: string;
  first_name: string;
  last_name: string;
  password: string;
  status: "Active" | "Inactive" | "Locked";
  superAdmin?: boolean;
  roleId?: ObjectId;
  employeeId?: string;
  avatarUrl?: string;
  encryptedTotp?: string;
  selfEnrollment?: boolean;
  mustChangePassword?: boolean;
  enrollmentDigest?: string;
  enrollmentExpiresAt?: Date;
  lastTotpStep?: number;
  backupDigests?: string[];
  loginFailures?: number | null;
  lockLevel?: number;
  lockUntil?: Date | null;
  lastLoginAt?: Date;
  lastDevice?: string;
  credentialVersion?: number | null;
}
export interface Role extends Versioned {
  _id: ObjectId;
  name: string;
  slug: string;
  description?: string;
  permissionIds: string[];
  status: "ACTIVE" | "INACTIVE";
}
export interface Challenge {
  _id: string;
  staffId: ObjectId;
  credentialVersion: number;
  attempts: number;
  expiresAt: Date;
  usedAt?: Date;
  enrollment?: string;
  /** login: sign-in step; reset: forgot password (activated accounts); invite: first password for a new account */
  purpose: "login" | "reset" | "invite";
}
export interface Session {
  _id: ObjectId;
  staffId: ObjectId;
  credentialVersion: number;
  digest: string;
  createdAt: Date;
  expiresAt: Date;
  idleUntil: Date;
  revokedAt?: Date;
  consumedDigests?: string[];
  freshUntil?: Date;
}
interface AuditEvent {
  userId?: string;
  actorName: string;
  action: string;
  entityType: string;
  entityId?: string;
  ip: string;
  at: Date;
  before?: unknown;
  after?: unknown;
}

export function database() {
  if (!mongoose.connection.db) throw new Error("Database unavailable");
  return mongoose.connection.db;
}

export const staff = () => database().collection<Staff>("users");
export const roles = () => database().collection<Role>("staff_roles");
export const challenges = () => database().collection<Challenge>("staff_challenges");
export const sessions = () => database().collection<Session>("staff_sessions");
export const audits = () => database().collection<AuditEvent>("ngt_audit_events");
export const counters = () => database().collection<{ _id: string; hits: number[]; lastAccepted: boolean; expiresAt: Date }>("ngt_rate_limits");
export const live = { deletedAt: null };
export const initialVersion = { $in: [null, 0] };

export async function secureIndexes() {
  await Promise.all([
    database().collection("ngt_message_templates").createIndex({ servicePath:1,channel:1,audience:1 },
      { unique:true, partialFilterExpression:{custom:true,bound:true,enabled:true,deletedAt:null} }),
    challenges().createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    sessions().createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    sessions().createIndex({ staffId: 1 }),
    counters().createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    roles().createIndex({ slug: 1 }, { unique: true }),
    audits().createIndex({ at: -1 }),
    staff().createIndex({ superAdmin: 1 }, { unique: true, partialFilterExpression: { superAdmin: true } }),
    whatsAppTemplatesIndexes(),
    emailTemplatesIndexes(),
  ]);
}

export interface SystemAuditContext {
  systemActor: string;
  ip?: string;
}

export async function auditSystem(ctx: SystemAuditContext, action: string, entityType: string, entityId?: string, before?: unknown, after?: unknown) {
  await audits().insertOne({
    actorName: ctx.systemActor,
    action, entityType, entityId, ip: ctx.ip ?? "system", at: new Date(), before, after,
  });
}

export async function auditAny(ctx: Request | SystemAuditContext, action: string, entityType: string, entityId?: string, before?: unknown, after?: unknown) {
  if ("systemActor" in ctx) return auditSystem(ctx, action, entityType, entityId, before, after);
  return audit(ctx, action, entityType, entityId, before, after);
}

export async function audit(req: Request, action: string, entityType: string, entityId?: string, before?: unknown, after?: unknown) {
  const actor = req.res?.locals.actor as Staff | undefined;
  await audits().insertOne({
    userId: actor?._id.toHexString(),
    actorName: actor ? actor.first_name + " " + actor.last_name : "Unauthenticated",
    action, entityType, entityId, ip: req.ip ?? "unknown", at: new Date(), before, after,
  });
}
