/* Phone calls are not set up on this backend (see calling.service.ts): no one is ready to take a call from the chat, so
   "Call me now" is not offered and the chat arranges a call back. */
export const transferReady = async (): Promise<boolean> => false;

/** The team member who has this number (none: phone calling is not set up here) */
export const memberOfNumber = async (_number?: string): Promise<{ name: string } | null> => null;
