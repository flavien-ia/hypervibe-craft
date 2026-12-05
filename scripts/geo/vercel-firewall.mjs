#!/usr/bin/env node
// vercel-firewall.mjs - Whether the Vercel firewall of the linked project turns AI robots away,
// read for /geo. Read only: nothing is ever changed here, the person decides in the dashboard.
//
// What Vercel says (its documentation and its API reference, read on 05/12/2026): the firewall has
// an "AI Bots" managed ruleset, inactive by default (the dashboard calls that Allow), which a
// project can set to Log (records, blocks nothing) or Deny (turns the robots away), for all AI
// robots or, where the team has them, per category (AI Crawlers, AI Assistants). The published
// configuration is read by `GET /v1/security/firewall/config?projectId=<id>[&teamId=<id>]`, which
// answers {active, draft, versions}: `active` is null for a project whose firewall was never
// configured (read that day on a real project), else it carries `firewallEnabled` and
// `managedRules.ai_bots` ({active, action: "log" | "deny" | "challenge"}). The shape of the
// per-category setting is not in the reference: every object found under `ai_bots` that carries
// an `active` or an `action` is read as one setting, whatever its depth.
//
//   node vercel-firewall.mjs [--project-dir <dir>]
//
// One JSON object on stdout: {ok, readable, configured, firewallEnabled, aiBots: [{name, active,
// action}], turnsAway, draft, findings: [...], procedure}. `turnsAway` is true when a setting of
// the ruleset is active with Deny or Challenge on an enabled firewall. When the reading fails
// (project not linked, Vercel CLI too old for `vercel api`, not logged in, refused), `readable` is
// false, `reason` says why and `procedure` says where to look in the dashboard.
//
// The reading goes through the Vercel CLI (`vercel api`), which owns the login and refreshes it,
// like scripts/vercel/plan.mjs. The team is named when the link names one; a link to a personal
// scope (an older account) sends no team, as the reference allows.
//
// Exit codes: 0 read, 3 it could not be read (said in `reason`), 5 usage.

import { resolve } from "node:path";
import { runCli } from "../_spawn.mjs";
import { extractJson, readLinkedProject } from "../vercel/plan.mjs";

export const EXIT = { OK: 0, UNREADABLE: 3, USAGE: 5 };
export const PROCEDURE =
  "In the Vercel dashboard, open the project, then Firewall, then Rules: the Bot Management section shows the AI Bots ruleset (Allow is the default; Log records without blocking; Deny turns AI robots away), for all AI robots or per category (AI Crawlers, AI Assistants).";
const TURNS_AWAY = new Set(["deny", "challenge"]);

/** The API path that lists the firewall configurations of a linked project. */
export function endpointFor({ orgId, projectId }) {
  const team = typeof orgId === "string" && orgId.startsWith("team_") ? `&teamId=${encodeURIComponent(orgId)}` : "";
  return `/v1/security/firewall/config?projectId=${encodeURIComponent(projectId)}${team}`;
}

/** Every setting found under `ai_bots`: the ruleset itself, then its categories when it has some. */
function settings(node, name, out = []) {
  if (!node || typeof node !== "object" || Array.isArray(node)) return out;
  if (typeof node.active === "boolean" || typeof node.action === "string") {
    out.push({ name, active: node.active === true, action: typeof node.action === "string" ? node.action.toLowerCase() : null });
  }
  for (const [key, value] of Object.entries(node)) settings(value, key, out);
  return out;
}

/** What the answer of the configurations' listing says of AI robots. */
export function aiBotsOf(body) {
  if (!body || typeof body !== "object" || !("active" in body)) return null;
  const active = body.active;
  const draft = body.draft != null;
  if (active == null) {
    return {
      configured: false,
      firewallEnabled: null,
      aiBots: [],
      turnsAway: false,
      draft,
      findings: ["The project's firewall was never configured: the AI Bots ruleset is at its default (Allow), nothing turns AI robots away there."],
    };
  }
  const firewallEnabled = active.firewallEnabled !== false;
  const aiBots = settings(active.managedRules?.ai_bots, "ai_bots");
  const denying = aiBots.filter((s) => s.active && TURNS_AWAY.has(s.action));
  const turnsAway = firewallEnabled && denying.length > 0;
  const findings = [];
  if (!aiBots.length || aiBots.every((s) => !s.active)) findings.push("The AI Bots ruleset is inactive (Allow): the firewall turns no AI robot away.");
  else if (turnsAway) findings.push(`The AI Bots ruleset turns AI robots away (${denying.map((s) => `${s.name}: ${s.action}`).join(", ")}): they are refused at the host, whatever robots.txt and Cloudflare say.`);
  else if (!firewallEnabled) findings.push("The AI Bots ruleset is set, but the project's firewall is disabled: nothing is turned away while it stays so.");
  else findings.push("The AI Bots ruleset only records (Log): it blocks nothing.");
  if (draft) findings.push("Changes to the firewall are waiting, not published: they do nothing until the person publishes them in the dashboard.");
  return { configured: true, firewallEnabled, aiBots, turnsAway, draft, findings };
}

/** Reads the linked project of `dir`. `cli(args)` answers {status, stdout, stderr, error?}. */
export function read({ dir = process.cwd(), cli } = {}) {
  const unreadable = (reason) => ({ code: EXIT.UNREADABLE, out: { ok: false, readable: false, reason, procedure: PROCEDURE } });
  const linked = readLinkedProject(dir);
  if (!linked?.projectId) return unreadable(`no Vercel link in ${dir} (.vercel/project.json)`);
  const endpoint = endpointFor(linked);
  // `input: ""` closes stdin: a CLI that is not logged in must not wait for an answer.
  const run = cli ?? ((args) => runCli("vercel", args, { cwd: dir, timeout: 30000, input: "" }));
  const r = run(["api", endpoint]);
  if (r.error || r.status !== 0) {
    const detail = String(r.stderr || r.stdout || r.error?.message || "").trim().split("\n").pop() ?? "";
    return unreadable(`vercel api failed: ${detail.slice(0, 160)}`);
  }
  const said = aiBotsOf(extractJson(r.stdout));
  if (!said) return unreadable("the answer does not have the documented shape (no `active`)");
  return { code: EXIT.OK, out: { ok: true, readable: true, ...said, procedure: PROCEDURE } };
}

function main(argv) {
  const known = new Set(["--project-dir"]);
  const unknown = argv.filter((a, i) => a.startsWith("--") ? !known.has(a) : argv[i - 1] !== "--project-dir");
  if (unknown.length) {
    process.stdout.write(`${JSON.stringify({ ok: false, error: "Usage: vercel-firewall.mjs [--project-dir <dir>]" })}\n`);
    process.exitCode = EXIT.USAGE;
    return;
  }
  const i = argv.indexOf("--project-dir");
  const { code, out } = read({ dir: resolve(i >= 0 && argv[i + 1] ? argv[i + 1] : process.cwd()) });
  process.stdout.write(`${JSON.stringify(out)}\n`);
  process.exitCode = code;
}

// Run only when launched, never when imported by the recette.
// ─── Launched as a script, or imported ────────────────────────────────────────
// Node gives a module its real path and keeps in argv[1] the path as it was typed. Compared as
// they come, the two differ as soon as the plugin is reached through a symbolic link (macOS's
// temporary folder, a ~/.claude kept by a configuration repository): the script then did
// nothing and exited 0, "I could not" read as "nothing to report" (outside review, 3.3.9).
// Both are read to their real path. The same block in every script, held by
// scripts/tests/test-entry-point.mjs.
import { realpathSync as realPathOf } from "node:fs";
import { fileURLToPath as pathOfUrl } from "node:url";
function launchedDirectly() {
  try {
    if (!process.argv[1]) return false;
    const self = realPathOf(pathOfUrl(import.meta.url));
    const launched = realPathOf(process.argv[1]);
    return process.platform === "win32" ? self.toLowerCase() === launched.toLowerCase() : self === launched;
  } catch {
    return false;
  }
}

const invokedDirectly = launchedDirectly();
if (invokedDirectly) main(process.argv.slice(2));
