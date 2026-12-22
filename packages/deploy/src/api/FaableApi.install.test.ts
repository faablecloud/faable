import test from "ava";
import { AxiosRequestConfig, AxiosResponse } from "axios";
import { FaableApi, INSTALL_TIMEOUT_MS } from "./FaableApi";

// POST /installation answers only once the app, its volume and its database
// exist (a Postgres one may take 90 s): with the client's 10 s the CLI and
// the MCP's install_blueprint failed while the installation went on.
test("createInstallation waits for the api longer than any database takes to be ready", async (t) => {
  const api = FaableApi.create();
  const seen: AxiosRequestConfig[] = [];
  api.client.defaults.adapter = async (config) => {
    seen.push(config);
    return { data: { id: "installation_1" }, status: 201, statusText: "Created", headers: {}, config } as AxiosResponse;
  };
  await api.createInstallation("project_6a8ebd616d2f4b0012345678", { blueprint: "n8n", name: "flows" });
  t.is(seen[0].timeout, INSTALL_TIMEOUT_MS);
  t.true(INSTALL_TIMEOUT_MS >= 120_000);
});
