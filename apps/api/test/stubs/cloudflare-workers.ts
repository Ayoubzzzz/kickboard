/** Minimal stand-in for the `cloudflare:workers` module so the Worker can be imported under Node/vitest. */
export class DurableObject<Env = unknown> {
  constructor(public ctx: any, public env: Env) {}
}
