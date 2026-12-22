// Every command of the CLI, as data (src/commands/root.ts), loaded on demand:
// the root list includes `faable commands`, which reads it, so a static
// import would be a cycle.
export const command_catalog = async () =>
  (await import('./root')).command_catalog()
