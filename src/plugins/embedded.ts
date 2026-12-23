import type { Product } from './contract'

// The products inside @faable/faable (arch/cli/plan-subpaquetes.md, «fuente
// embebida»): none since phase 7. Phase 4 took challenge out, phase 6 files,
// auth and mcp, phase 7 deploy: every product is installed
// (src/plugins/installed.ts, installed.json). The mechanism stays — this is
// still the only place the core may import a product (eslint:
// faable/product-boundaries) — should one ever need to ride inside again.
export const EMBEDDED: Product[] = []
