/** An error whose message is safe and useful to show on screen. */
export class UserError extends Error {}

/** Postgres error code behind a failed query. 23505 is a duplicate. */
export const pgCode = (e: unknown) => (e as { cause?: { code?: string } })?.cause?.code
