import type { Model, Schema } from "mongoose";

/**
 * Nothing is hard-deleted on this backend (AGENTS.md → Data rules): a record is archived with deletedAt, and every read or
 * update of its model skips archived ones unless the query names deletedAt itself.
 */
export function softDelete(schema: Schema) {
  schema.add({ deletedAt: { type: Date, default: null } });
  schema.pre(/^(?:find|findOne|findOneAndUpdate|countDocuments|updateOne|updateMany)$/, function (this: any) {
    if (this.getFilter().deletedAt === undefined) this.where({ deletedAt: null });
  });
}

export async function archive(model: Model<any>, filter: Record<string, unknown>, set: Record<string, unknown> = {}): Promise<number> {
  const result = await model.updateMany({ ...filter, deletedAt: null }, { $set: { ...set, deletedAt: new Date() } });
  return result.modifiedCount;
}
