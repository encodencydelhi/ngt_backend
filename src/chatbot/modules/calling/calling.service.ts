/*
 * Phone calls (Plivo telephony) are not part of this backend: "Call me now" in the chat is never offered (calling.team
 * transferReady() is false), so the chat arranges a call back instead. This stands in for the reference's AI Calling
 * module so the chat's code is unchanged; placing a call says plainly that it is not set up.
 */
export const placeOutboundCall = async (_options: Record<string, unknown>): Promise<{ _id: string; [key: string]: any }> => {
  throw new Error("Phone calling (Plivo) is not set up on this server");
};
