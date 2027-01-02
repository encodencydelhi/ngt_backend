import mongoose, { Schema } from "mongoose";
import { softDelete } from "../softDelete.ts";

/** Ganga's knowledge read from the Namo Gange Trust website (modules/chat/chat.website.ts): one passage of a page */
const chatWebPassageSchema = new Schema(
  {
    url: { type: String, default: "" },
    title: { type: String, default: "" },
    text: { type: String, required: true },
    hash: { type: String, required: true, unique: true },
    embedding: { type: [Number], default: [] },
  },
  { timestamps: true }
);

chatWebPassageSchema.plugin(softDelete);

export const ChatWebPassage = mongoose.model("ChatWebPassage", chatWebPassageSchema);
