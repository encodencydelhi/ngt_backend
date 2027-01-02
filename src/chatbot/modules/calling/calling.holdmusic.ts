/* Phone calls are not set up on this backend (see calling.service.ts): no one is rung for a call from the chat. */
export const chainPerson = (_call: unknown, _attempt: number): { name?: string; number?: string; designation?: string } | null => null;
