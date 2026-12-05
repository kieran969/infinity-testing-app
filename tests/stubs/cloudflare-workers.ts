/** Vitest stand-in. Secrets in tests come from process.env via readEnv. */
export const env: Record<string, unknown> = {};
export class DurableObject {
  constructor(
    public ctx: unknown,
    public env: unknown,
  ) {}
}
