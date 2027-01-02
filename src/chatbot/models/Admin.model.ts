/*
 * The team as the chatbot sees it (assigning enquiries, "who did this"): the backend's staff accounts (collection
 * "users", src/secure/store.ts), read only. Each member has `name` ("First Last"), `email` and `isActive` (status Active).
 * Only the query shapes the chatbot uses are offered: find(filter).select().sort().lean(), findById(id).select().lean().
 */
import { ObjectId } from "mongodb";
import { live, staff } from "../../secure/store.ts";

type Member = { _id: ObjectId; name: string; fullName: string; email: string; isActive: boolean };

const asMember = (user: any): Member => {
  const name = [user.first_name, user.last_name].filter(Boolean).join(" ").trim();
  return { _id: user._id, name, fullName: name, email: user.email || "", isActive: user.status === "Active" };
};

class Query<T> implements PromiseLike<T> {
  private order = 0;
  private readonly run: () => Promise<Member[]>;
  private readonly one: boolean;
  constructor(run: () => Promise<Member[]>, one: boolean) {
    this.run = run;
    this.one = one;
  }
  select(_fields?: unknown) {
    return this;
  }
  sort(spec?: Record<string, number>) {
    this.order = spec?.name ?? 0;
    return this;
  }
  lean<R = T>(): Query<R> {
    return this as unknown as Query<R>;
  }
  private async result(): Promise<T> {
    const rows = await this.run();
    if (this.order) rows.sort((a, b) => a.name.localeCompare(b.name) * this.order);
    return (this.one ? rows[0] ?? null : rows) as T;
  }
  then<A = T, B = never>(ok?: ((value: T) => A | PromiseLike<A>) | null, fail?: ((reason: unknown) => B | PromiseLike<B>) | null) {
    return this.result().then(ok, fail);
  }
  exec() {
    return this.result();
  }
  catch<B = never>(fail?: ((reason: unknown) => B | PromiseLike<B>) | null) {
    return this.result().catch(fail);
  }
}

export const Admin = {
  find(filter: { isActive?: boolean } = {}) {
    return new Query<Member[]>(async () => {
      const where = filter.isActive ? { ...live, status: "Active" } : { ...live };
      return (await staff().find(where as any).limit(500).toArray()).map(asMember);
    }, false);
  },
  /** findOne({ phone: { $regex: "<10 digits>$" } }): the member whose mobile ends with those digits */
  findOne(filter: { phone?: { $regex: string } } = {}) {
    return new Query<Member | null>(async () => {
      const digits = String(filter.phone?.$regex || "").replace(/\D/g, "");
      if (digits.length < 10) return [];
      const user = await staff().findOne({ ...live, mobile: { $regex: digits + "$" } } as any);
      return user ? [asMember(user)] : [];
    }, true);
  },
  findById(id: string | ObjectId) {
    return new Query<Member | null>(async () => {
      if (!ObjectId.isValid(String(id))) return [];
      const user = await staff().findOne({ _id: new ObjectId(String(id)) });
      return user ? [asMember(user)] : [];
    }, true);
  },
};
