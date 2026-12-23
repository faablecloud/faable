import { CommandModule } from "yargs";

import { getMe } from "../../api/auth";
import { FaableClient } from "../../api/client";
import { requireApi } from "../../api/context";
import { SOURCE_LABEL, requireProject } from "../../api/project";
import { loadLiveCredentials } from "../../api/session";
import { bearer_strategy } from "../../api/strategies/bearer.strategy";
import { CredentialsStore } from "../../lib/CredentialsStore";
import { json_option, print, print_json } from "../../lib/listing";
import { CliError, NOT_LOGGED_IN } from "../../lib/errors";
import type { Plugin, Product, WhoamiSection } from "../../plugins/contract";
import { load_product, whoami_products } from "../../plugins/registry";

// Who you are, and what the CLI acts on: the active project, and what each
// product says it acts on (the Auth tenant `faable auth` would manage). The
// context is best-effort — a missing project is something to show, not a
// reason to fail `whoami`.
const describeContext = async (token: string) => {
  const api = FaableClient.create({ authStrategy: bearer_strategy, auth: { token } });
  let project: { id: string; name?: string; source: string } | { error: string };
  const sections: WhoamiSection[] = [];
  try {
    const { id, source } = await requireProject(api);
    const p = await api.getProject(id).catch(() => undefined);
    project = { id, name: p?.name, source };
  } catch (e) {
    project = { error: (e as Error).message };
  }
  const { sections: own, notes } = await product_sections(api);
  sections.push(...own);
  return { project, sections, notes };
};

// What each product says it acts on (cli-auth: the tenant). A product that
// cannot be had — not installed and no network, FAABLE_PLUGINS_OFFLINE, a
// registry that refuses it — is a line that says so (`notes`, in the text
// only: its key in --json is the product's to name), never a failed
// `whoami`: who you are does not depend on it.
export const product_sections = async (
  api: FaableClient,
  products: Product[] = whoami_products(),
  load: (p: Product) => Promise<Plugin> = load_product
): Promise<{ sections: WhoamiSection[]; notes: string[] }> => {
  const sections: WhoamiSection[] = [];
  const notes: string[] = [];
  for (const product of products) {
    try {
      const plugin = await load(product);
      if (plugin.whoami) sections.push(await plugin.whoami(api));
    } catch (e) {
      if (!(e instanceof CliError) || !e.code.startsWith("plugin_")) throw e;
      notes.push(`${product.manifest.name}: not shown — ${e.message}`);
    }
  }
  return { sections, notes };
};

export const whoami: CommandModule<unknown, { json?: boolean }> = {
  command: "whoami",
  describe: "Show the logged in user, the active project and its Auth tenant",
  builder: (yargs) => json_option(yargs) as any,
  handler: async (args) => {
    const store = new CredentialsStore();
    // Auto-refreshes an expired token via the stored refresh_token.
    const config = await loadLiveCredentials(store);

    // Bearer token from the environment (CI) or a local `faable login`.
    const token = process.env.FAABLE_TOKEN || config?.token;

    // An API key from the environment (the hosted MCP server). It cannot be
    // introspected at /me, and it acts with its owner's access — not only on
    // the project it was created in — so the project is whatever this call
    // pinned, if anything.
    if (!token && process.env.FAABLE_API_KEY) {
      const { api } = await requireApi();
      const project = await requireProject(api)
        .then(async ({ id, source }) => ({
          id,
          name: (await api.getProject(id).catch(() => undefined))?.name,
          source,
        }))
        .catch(() => null);
      if (args.json) return print_json({ credential: "apikey", project });
      print("Logged in with: an API key");
      print(
        `Project:      ${project ? `${project.name ?? ""} (${project.id})` : "none — pass --project"}`
      );
      return;
    }

    if (!token) {
      // API-key sessions can't be introspected at the auth server's /me; fall
      // back to the email captured at login time.
      if (config?.apikey && config.email) {
        if (args.json) return print_json({ email: config.email, credential: "apikey" });
        print(`Logged in as: ${config.email} (API key)`);
        return;
      }
      throw new CliError("not_logged_in", NOT_LOGGED_IN);
    }

    let me: { email: string };
    try {
      // Validate against the Auth server (it issued the token); the deploy API
      // has no /me route.
      me = await getMe(token);
    } catch (e) {
      throw new CliError(
        "session_expired",
        "Your Faable session has expired or is invalid. Run `faable login` to sign in again.",
        { status: 401, cause: e }
      );
    }

    const { project, sections, notes } = await describeContext(token);
    if (args.json) {
      return print_json({
        email: me.email,
        credential: "token",
        project,
        ...Object.fromEntries(sections.map((s) => [s.key, s.value])),
      });
    }

    print(`Logged in as: ${me.email}`);
    if ("error" in project) {
      print(`Project:      none — faable project use <id|name>`);
    } else {
      const name = project.name ? `${project.name} (${project.id})` : project.id;
      print(`Project:      ${name}  [${SOURCE_LABEL[project.source as keyof typeof SOURCE_LABEL]}]`);
    }
    for (const section of sections) print(section.text);
    for (const note of notes) print(note);
  },
};
