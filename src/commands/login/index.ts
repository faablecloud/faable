import { CommandModule } from "yargs";
import { FaableClient } from "../../api/client";
import { getDeviceCode, getDeviceToken, getMe } from "../../api/auth";
import { isTokenLive } from "../../api/session";
import { CredentialsStore } from "../../lib/CredentialsStore";
import open from "open";
import ora from "ora";
import prompts from "prompts";
import { log } from "../../log";
import { bearer_strategy } from "../../api/strategies/bearer.strategy";
import { noProjectsNotice } from "./noProjects";

const wait = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

const renderUserCodeBlock = (code: string): string => {
  const padded = `   ${code}   `;
  const border = "─".repeat(padded.length);
  return [
    "",
    `  ┌${border}┐`,
    `  │${padded}│`,
    `  └${border}┘`,
    "",
  ].join("\n");
};

type OAuthError = {
  error?: string;
  error_description?: string;
};

const extractOAuthError = (e: any): OAuthError => {
  const data = e?.response?.data || e?.cause?.response?.data || {};
  if (typeof data === "object") return data as OAuthError;
  return {};
};

export const login: CommandModule = {
  command: "login",
  describe: "Login to Faable",
  builder: (yargs) => {
    return yargs
      .option("apikey", {
        type: "string",
        description: "Login using an API Key",
      })
      .option("token", {
        type: "string",
        description: "Login using an OIDC token",
      })
      .showHelpOnFail(false) as any;
  },
  handler: async (args) => {
    const { apikey, token } = args as any;
    const store = new CredentialsStore();

    // Interactive flow only: if there's already a session, confirm before
    // re-authenticating. Flag-based logins (--apikey/--token) are an explicit
    // re-auth (and often scripted), so they skip the prompt and overwrite.
    if (!apikey && !token) {
      const existing = await store.loadCredentials();
      // Only a still-valid bearer session (or an API key) counts as "logged
      // in". An expired token is a dead session, so skip the prompt and go
      // straight to re-login instead of misleadingly saying "already logged in".
      const hasLiveSession =
        (!!existing?.token && isTokenLive(existing.token)) ||
        !!existing?.apikey;
      if (hasLiveSession) {
        const who = existing?.email ? ` as ${existing.email}` : "";
        const { proceed } = await prompts({
          type: "confirm",
          name: "proceed",
          message: `You are already logged in${who}. Log out and log in again?`,
          initial: false,
        });
        if (!proceed) {
          log.info("Keeping current session. Run `faable logout` to log out.");
          return;
        }
        await store.deleteCredentials();
      }
    }

    if (apikey) {
      log.info("Logging in with API Key...");
      const tempApi = FaableClient.create({ auth: { apikey }, authStrategy: (await import("../../api/strategies/apikey.strategy")).apikey_strategy });
      try {
        const me = await tempApi.getMe();
        await store.saveCredentials({ apikey, email: me.email });
        log.info(`✅ Successfully logged in as ${me.email}`);
      } catch {
        log.error("❌ Invalid API Key");
        process.exit(1);
      }
      return;
    }

    if (token) {
        log.info("Logging in with OIDC token...");
        const tempApi = FaableClient.create({ auth: { idToken: token }, authStrategy: (await import("../../api/strategies/oidc.strategy")).oidc_strategy });
        try {
          const me = await tempApi.getMe();
          await store.saveCredentials({ token, email: me.email });
          log.info(`✅ Successfully logged in as ${me.email}`);
        } catch {
          log.error("❌ Invalid OIDC token");
          process.exit(1);
        }
        return;
    }

    // Interactive Device Authorization Grant (RFC 8628)
    log.info("Starting browser-based authentication...");

    let device_code: string;
    let user_code: string;
    let verification_uri: string;
    let verification_uri_complete: string;
    let interval: number;
    let expires_in: number;

    try {
      const dc = await getDeviceCode();
      device_code = dc.device_code;
      user_code = dc.user_code;
      verification_uri = dc.verification_uri;
      verification_uri_complete = dc.verification_uri_complete;
      interval = dc.interval;
      expires_in = dc.expires_in;
    } catch (e: any) {
      log.error(`❌ Failed to start authentication: ${e.message}`);
      process.exit(1);
    }

    process.stdout.write(renderUserCodeBlock(user_code));
    log.info(`If your browser doesn't open automatically, visit: ${verification_uri}`);

    try {
      await open(verification_uri_complete);
    } catch {
      log.warn("Could not open browser automatically.");
    }

    const start = Date.now();
    const timeoutMs = expires_in * 1000;
    let currentInterval = interval;

    // The user has a deadline and no way to see it: the code dies on the
    // server whether or not they are still typing, and the only feedback used
    // to be the spinner going quiet for minutes and then failing. Show what is
    // left. See arch/auth/cli-device-code-first-login.md.
    const remainingLabel = () => {
      const left = Math.max(0, timeoutMs - (Date.now() - start));
      const mins = Math.floor(left / 60000);
      const secs = Math.floor((left % 60000) / 1000);
      return `${mins}:${secs.toString().padStart(2, "0")}`;
    };
    const waitingText = (suffix = "") =>
      `Waiting for confirmation in browser… (code expires in ${remainingLabel()})${suffix}`;

    const spinner = ora({
      text: waitingText(),
      spinner: "dots",
    }).start();
    const ticker = setInterval(() => {
      spinner.text = waitingText(
        currentInterval > interval ? ` (slowed polling to ${currentInterval}s)` : ""
      );
    }, 1000);
    ticker.unref?.();

    let cancelled = false;
    const onSigint = () => {
      cancelled = true;
      clearInterval(ticker);
      spinner.stop();
      process.stderr.write("\nLogin cancelled.\n");
      process.exit(130);
    };
    process.once("SIGINT", onSigint);

    try {
      while (!cancelled && Date.now() - start < timeoutMs) {
        await wait(currentInterval * 1000);
        if (cancelled) return;

        try {
          const { access_token, refresh_token } = await getDeviceToken(device_code);
          if (access_token) {
            spinner.stop();
            // Validate the freshly issued token against the Auth server (it
            // issued the token). The deploy API has no /me route.
            const me = await getMe(access_token);
            // Persist the refresh_token so the session can be renewed silently
            // when the access token expires (see api/session.ts).
            await store.saveCredentials({
              token: access_token,
              refresh_token,
              email: me.email,
            });
            log.info(`✅ Successfully logged in as ${me.email}`);
            const notice = await noProjectsNotice(
              FaableClient.create({
                authStrategy: bearer_strategy,
                auth: { token: access_token },
              }),
              me.email
            );
            if (notice) log.warn(notice);
            return;
          }
        } catch (e: any) {
          const { error, error_description } = extractOAuthError(e);

          if (error === "authorization_pending") {
            continue;
          }

          if (error === "slow_down") {
            currentInterval += 5;
            continue;
          }

          if (error === "access_denied") {
            spinner.stop();
            log.error("❌ Authorization denied. Run `faable login` again to retry.");
            process.exit(1);
          }

          if (error === "expired_token") {
            spinner.stop();
            log.error("❌ Code expired. Run `faable login` again to start over.");
            process.exit(1);
          }

          // Unknown OAuth error or non-OAuth failure
          spinner.stop();
          const detail = error_description || error || e?.message || "unknown error";
          log.error(`❌ Authentication failed: ${detail}`);
          process.exit(1);
        }
      }

      spinner.stop();
      log.error("❌ Code expired. Run `faable login` again to start over.");
      process.exit(1);
    } finally {
      clearInterval(ticker);
      process.removeListener("SIGINT", onSigint);
    }
  },
};
