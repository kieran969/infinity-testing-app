declare module "cloudflare:workers" {
  export const env: Record<string, unknown>;
  export class DurableObject {
    constructor(ctx: unknown, env: unknown);
    protected ctx: unknown;
    protected env: unknown;
  }
}
