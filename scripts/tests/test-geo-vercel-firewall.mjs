#!/usr/bin/env node
// test-geo-vercel-firewall.mjs - /geo reads by itself whether the Vercel firewall of the linked
// project turns AI robots away (scripts/geo/vercel-firewall.mjs), where it used to ask the person
// to go and look in the dashboard. Held here: the address read (the team named when the link names
// one, none for a personal scope), what each answer means (never configured, inactive, Log, Deny,
// a category that denies, a firewall disabled, changes not published), the reading that fails
// (no link, a CLI that refuses) handed back with the dashboard's procedure, and nothing ever
// written. No network, no login: the CLI is a function of the recette.
//
//   node scripts/tests/test-geo-vercel-firewall.mjs

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const fw = await import(pathToFileURL(join(ROOT, "scripts", "geo", "vercel-firewall.mjs")).href);

let checks = 0;
let failures = 0;
function check(label, ok, detail = "") {
  checks += 1;
  if (!ok) failures += 1;
  console.log(`${ok ? "OK  " : "FAIL"} ${label}${ok || !detail ? "" : `   (${String(detail).slice(0, 400)})`}`);
}

const config = (aiBots, more = {}) => ({ active: { firewallEnabled: true, managedRules: aiBots === undefined ? {} : { ai_bots: aiBots }, ...more }, draft: null, versions: [] });

console.log("── L'adresse lue ──");
check("a link to a team names the team", fw.endpointFor({ orgId: "team_ABC", projectId: "prj_1" }) === "/v1/security/firewall/config?projectId=prj_1&teamId=team_ABC");
check("a link to a personal scope sends no team", fw.endpointFor({ orgId: "usr_ABC", projectId: "prj_1" }) === "/v1/security/firewall/config?projectId=prj_1");

console.log("\n── Ce que la réponse veut dire ──");
{
  const never = fw.aiBotsOf({ active: null, draft: null, versions: [] });
  check("a firewall never configured: the ruleset is at its default, nothing is turned away", never.configured === false && never.turnsAway === false && never.aiBots.length === 0 && /never configured/.test(never.findings[0]));
  const none = fw.aiBotsOf(config(undefined));
  check("a configuration without the ruleset: inactive, nothing turned away", none.configured === true && none.turnsAway === false && /inactive/.test(none.findings[0]));
  const off = fw.aiBotsOf(config({ active: false, action: "deny" }));
  check("the ruleset set to Deny but inactive turns nothing away", off.turnsAway === false && /inactive/.test(off.findings[0]), JSON.stringify(off));
  const log = fw.aiBotsOf(config({ active: true, action: "log" }));
  check("Log records and blocks nothing", log.turnsAway === false && /only records/.test(log.findings[0]));
  const deny = fw.aiBotsOf(config({ active: true, action: "deny" }));
  check("Deny turns AI robots away, and it is said", deny.turnsAway === true && /turns AI robots away \(ai_bots: deny\)/.test(deny.findings[0]), JSON.stringify(deny.findings));
  check("Challenge turns them away too: a robot does not answer a challenge", fw.aiBotsOf(config({ active: true, action: "challenge" })).turnsAway === true);
  const group = fw.aiBotsOf(config({ active: true, action: "log", ruleGroups: { "ai-crawlers": { active: true, action: "deny" }, "ai-assistants": { active: false, action: "deny" } } }));
  check("a category that denies is found whatever its depth, and named", group.turnsAway === true && /ai-crawlers: deny/.test(group.findings[0]) && !/ai-assistants/.test(group.findings[0]), JSON.stringify(group));
  const disabled = fw.aiBotsOf(config({ active: true, action: "deny" }, { firewallEnabled: false }));
  check("a firewall disabled turns nothing away, whatever the ruleset says", disabled.turnsAway === false && disabled.firewallEnabled === false && /disabled/.test(disabled.findings[0]));
  const draft = fw.aiBotsOf({ ...config({ active: false }), draft: { firewallEnabled: true } });
  check("changes not published are said, and count for nothing", draft.draft === true && draft.turnsAway === false && draft.findings.some((f) => /not published/.test(f)));
  check("an answer without the documented shape is not read as \"nothing blocked\"", fw.aiBotsOf({ error: { code: "forbidden" } }) === null && fw.aiBotsOf(null) === null);
}

console.log("\n── La lecture, par la ligne de commande de l'hébergeur ──");
const dir = mkdtempSync(join(tmpdir(), "hv-geo-fw-"));
try {
  const calls = [];
  const cli = (answer) => (args) => {
    calls.push(args);
    return answer;
  };
  const noLink = fw.read({ dir, cli: cli({ status: 0, stdout: "{}" }) });
  check("no link in the folder: said, with where to look, and nothing is called", noLink.code === fw.EXIT.UNREADABLE && noLink.out.readable === false && /no Vercel link/.test(noLink.out.reason) && noLink.out.procedure === fw.PROCEDURE && calls.length === 0);
  mkdirSync(join(dir, ".vercel"));
  writeFileSync(join(dir, ".vercel", "project.json"), JSON.stringify({ orgId: "team_ABC", projectId: "prj_1" }));
  const read = fw.read({ dir, cli: cli({ status: 0, stdout: `Vercel CLI 68.6.0\n${JSON.stringify(config({ active: true, action: "deny" }))}\n` }) });
  check("the answer is read past the CLI's own lines", read.code === fw.EXIT.OK && read.out.readable === true && read.out.turnsAway === true, JSON.stringify(read));
  check("one call, a reading of the documented address, with the team", calls.length === 1 && calls[0].join(" ") === "api /v1/security/firewall/config?projectId=prj_1&teamId=team_ABC", JSON.stringify(calls));
  const refused = fw.read({ dir, cli: cli({ status: 1, stdout: "", stderr: "Error: Not authorized (403)\n" }) });
  check("a refusal is not \"nothing blocked\": unreadable, its words kept, the dashboard's procedure given", refused.code === fw.EXIT.UNREADABLE && refused.out.readable === false && /Not authorized/.test(refused.out.reason) && refused.out.procedure === fw.PROCEDURE);
  const old = fw.read({ dir, cli: cli({ status: 0, stdout: "Unknown command" }) });
  check("a CLI that answers something else is unreadable too", old.code === fw.EXIT.UNREADABLE && old.out.readable === false);
} finally {
  rmSync(dir, { recursive: true, force: true });
}

console.log("\n── Lecture seule, et la skill s'en sert ──");
{
  const source = readFileSync(join(ROOT, "scripts", "geo", "vercel-firewall.mjs"), "utf8");
  const code = source.split("\n").filter((l) => !l.trim().startsWith("//")).join("\n");
  check("the script calls nothing but a reading: no method, no body, no field", !/["'`](?:-X|--method|-F|--field|-f|--raw-field|--input|PUT|POST|PATCH|DELETE)["'`]/.test(code) && !/firewall["'`],\s*["'`](?:publish|managed-rulesets)/.test(code));
  const skill = readFileSync(join(ROOT, "skills", "geo", "SKILL.md"), "utf8");
  check("/geo reads the host's firewall with the script", skill.includes("scripts/geo/vercel-firewall.mjs"));
  check("... and keeps asking the person when it cannot be read", /readable: false/.test(skill) && /procedure/.test(skill));
  check("... and never changes it: the person decides in the dashboard", /Never change it/.test(skill));
}

console.log(`\n${checks - failures}/${checks} checks`);
if (failures) process.exit(1);
