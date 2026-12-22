import { FaableClient } from "../../api/client";

// The device page signs up an email it does not know (arch/backlog.md §661): a
// typo in `faable login` gives a brand-new, empty account and the CLI used to
// say "Successfully logged in" all the same. Say so when the account the CLI
// ended up in has no project. Never fails the login: on any error, no notice.
export const noProjectsNotice = async (
  api: Pick<FaableClient, "listProjects">,
  email: string
): Promise<string | undefined> => {
  try {
    const { results } = await api.listProjects({ pageSize: 1 });
    if (results.length > 0) return undefined;
  } catch {
    return undefined;
  }
  return [
    `⚠️  ${email} has no Faable project yet.`,
    `   If you meant your usual account, run \`faable login\` again and type the email you signed up with.`,
    `   If this account is new on purpose, create a project at https://dashboard.faable.com.`,
  ].join("\n");
};
