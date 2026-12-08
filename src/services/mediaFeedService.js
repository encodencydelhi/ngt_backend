import MediaFeed from "../models/mediaFeed/mediaFeedModel.js";

const SECTION_GROUPS = [
  "featured",
  "tv",
  "digital",
  "newspaper",
  "business",
  "radio",
  "podcast",
  "social",
];

// An item is public-facing only when an admin has approved it (status published)
// and its AI verdict is not negative.
export const isApprovedItem = (item) => {
  if (!item || item.status !== "published") return false;
  const verdict = item.aiVerdict;
  if (!verdict) return true;
  if (verdict.relevant === false) return false;
  if (verdict.tone === "negative") return false;
  return true;
};

const comparePosts = (a, b) => {
  // pinned items first
  if ((b.pinned ? 1 : 0) !== (a.pinned ? 1 : 0)) {
    return b.pinned ? 1 : -1;
  }
  // ranked items first (ascending rank)
  const rankA = Number(a.rank) || 0;
  const rankB = Number(b.rank) || 0;
  if (rankA !== rankB) return rankA - rankB;
  // newest first within same pinned/rank
  const dateA = new Date(a.publishedAt || a.createdAt || 0).getTime();
  const dateB = new Date(b.publishedAt || b.createdAt || 0).getTime();
  return dateB - dateA;
};

export const publicFeed = async () => {
  const items = await MediaFeed.find({}).lean();
  const approved = items.filter(isApprovedItem);

  const groups = Object.fromEntries(
    SECTION_GROUPS.map((section) => [section, []])
  );

  for (const item of approved) {
    if (item.featured) {
      groups.featured.push(item);
    } else if (SECTION_GROUPS.includes(item.section)) {
      groups[item.section].push(item);
    }
  }

  for (const section of SECTION_GROUPS) {
    groups[section].sort(comparePosts);
  }

  return { items: approved, groups };
};

export const listPosts = async () => {
  const items = await MediaFeed.find({}).sort({
    pinned: -1,
    rank: 1,
    publishedAt: -1,
    createdAt: -1,
  }).lean();
  return items;
};

// Builds a stable dedup key when none is supplied.
const normalizeKey = (payload) => {
  if (payload.key) return String(payload.key).trim();
  const platform = payload.platform || "web";
  const id = payload.mediaUrl || payload.url || "";
  return `${platform}:${id}`;
};

export const createPost = async (payload) => {
  const key = normalizeKey(payload);
  const existing = await MediaFeed.findOne({ key }).lean();

  // If an auto-sync re-encounters a key that an admin already edited manually,
  // preserve the admin-owned fields and do not overwrite them.
  if (
    existing &&
    existing.origin === "manual" &&
    (payload.origin === "auto" || !payload.origin)
  ) {
    return existing;
  }

  const created = await MediaFeed.create({
    ...payload,
    key,
    origin: payload.origin || "manual",
  });
  return created;
};

export const updatePost = async (id, updates) => {
  const existing = await MediaFeed.findById(id);
  if (!existing) return null;

  const editableFields = [
    "kind",
    "platform",
    "format",
    "section",
    "tab",
    "featured",
    "official",
    "pinned",
    "rank",
    "origin",
    "brandMatches",
    "mediaUrl",
    "mediaType",
    "durationSec",
    "language",
    "archiveUrl",
    "title",
    "summary",
    "url",
    "thumbnail",
    "publishedAt",
  ];

  const sanitized = {};
  for (const field of editableFields) {
    if (updates[field] !== undefined) sanitized[field] = updates[field];
  }

  // Admin edits are manual — mark origin manual so auto-sync won't clobber them.
  sanitized.origin = "manual";

  if (updates.status !== undefined) {
    sanitized.status = updates.status;
  }
  if (updates.aiVerdict !== undefined) {
    sanitized.aiVerdict = updates.aiVerdict;
  }

  return MediaFeed.findByIdAndUpdate(id, sanitized, { new: true, lean: true });
};

export const setPostStatus = async (id, status) => {
  if (!["published", "review", "hidden"].includes(status)) return null;
  return MediaFeed.findByIdAndUpdate(
    id,
    { status, origin: "manual" },
    { new: true, lean: true }
  );
};

export const removePost = async (id) => {
  const deleted = await MediaFeed.findByIdAndDelete(id);
  return deleted || null;
};
