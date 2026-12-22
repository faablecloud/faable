// Every command of the CLI, loaded on demand: the root list includes `faable
// mcp`, whose Code Mode walks this tree, so a static import would be a cycle.
// In phase 2 of arch/cli/plan-subpaquetes.md it comes from the manifests.
export const root_commands = async () => (await import('./root')).ROOT_COMMANDS
