import test from "ava";
import { noProjectsNotice } from "./noProjects";

const api = (results: unknown[] | Error) => ({
  listProjects: async () => {
    if (results instanceof Error) throw results;
    return { results } as any;
  },
});

test("an account with no project is told, with the email it logged in as", async (t) => {
  const notice = await noProjectsNotice(api([]), "robin@example.eu");
  t.regex(notice ?? "", /robin@example\.eu has no Faable project yet/);
  t.regex(notice ?? "", /faable login` again/);
});

test("an account with a project gets no notice", async (t) => {
  t.is(await noProjectsNotice(api([{ id: "p1" }]), "a@b.c"), undefined);
});

test("an error asking for projects does not turn into a notice", async (t) => {
  t.is(await noProjectsNotice(api(new Error("503")), "a@b.c"), undefined);
});
