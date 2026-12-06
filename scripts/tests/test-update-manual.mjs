#!/usr/bin/env node
// test-update-manual.mjs - A copy installed before the rename never installs 3.5.0 by itself.
//
// From 3.5.0 the plugin is named `hypervibe-code`, and an update cannot rename an installed
// plugin. This recette holds: the decision (which versions are installed by hand), the plugin
// found under either name in a manifest and in an archive, the update script refusing an archive
// of the new name before it unpacks anything, and the skill saying it.
//
// Nothing here reaches the network: the script's `install` is played on archives built in a
// temporary folder.

import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateRawSync } from "node:zlib";
import { DOWNLOAD_PAGE, FIRST_RENAMED_VERSION, PLUGIN_NAMES, archiveRoot, compareVersions, mustInstallByHand, pluginEntry } from "../update/manual-install.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const SCRIPT = join(ROOT, "scripts", "update", "update-hypervibe.mjs");
let ok = 0;
let ko = 0;
function check(label, cond, detail = "") {
  if (cond) ok++;
  else ko++;
  console.log(`${cond ? "OK  " : "KO  "} ${label}${cond || !detail ? "" : `\n      ${detail}`}`);
}

/** A zip of stored or deflated entries, as the site builds one (no zip64, no encryption). */
function zip(files) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const nameBuf = Buffer.from(name, "utf8");
    const data = deflateRawSync(Buffer.from(text, "utf8"));
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(Buffer.byteLength(text), 22);
    local.writeUInt16LE(nameBuf.length, 26);
    locals.push(local, nameBuf, data);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(Buffer.byteLength(text), 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBuf);
    offset += 30 + nameBuf.length + data.length;
  }
  const dir = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, dir, end]);
}

/** A whole plugin as an archive holds one, under `root`, at `version` (60 files: the script
 *  refuses an archive that is too thin). */
function pluginFiles(root, version, name = root) {
  const files = { [`${root}/.claude-plugin/plugin.json`]: JSON.stringify({ name, version }) };
  for (let i = 0; i < 20; i++) {
    files[`${root}/skills/s${i}/SKILL.md`] = `skill ${i}`;
    files[`${root}/scripts/s${i}.mjs`] = `// script ${i}`;
    files[`${root}/templates/t${i}.txt`] = `template ${i}`;
  }
  return files;
}

const run = (args) => {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", windowsHide: true });
  let out = null;
  try {
    out = JSON.parse(r.stdout);
  } catch {
    out = null;
  }
  return { code: r.status, out, raw: `${r.stdout}${r.stderr}` };
};

console.log("── La décision ──");
check("la première version sous le nouveau nom est la 3.5.0, et le plugin se cherche sous ses deux noms, le nouveau d'abord", FIRST_RENAMED_VERSION === "3.5.0" && PLUGIN_NAMES.join(",") === "hypervibe-code,hypervibe");
check("les versions se comparent nombre par nombre (3.4.38 avant 3.5.0, 3.10.0 après 3.9.9)", compareVersions("3.4.38", "3.5.0") === -1 && compareVersions("3.10.0", "3.9.9") === 1 && compareVersions("3.5", "3.5.0") === 0);
check("une copie d'avant le renommage n'installe jamais elle-même la 3.5.0 ni une suivante", mustInstallByHand("3.4.39", "3.5.0") && mustInstallByHand("3.4.38", "3.6.2") && mustInstallByHand("2.7.9", "4.0.0"));
check("... mais elle installe toujours une corrective de sa ligne", !mustInstallByHand("3.4.38", "3.4.39") && !mustInstallByHand("3.4.39", "3.4.40"));
check("... et une copie d'après le renommage se met à jour comme avant", !mustInstallByHand("3.5.0", "3.5.1") && !mustInstallByHand("3.5.0", "4.0.0"));
check("la page de téléchargement est celle du site", DOWNLOAD_PAGE === "https://hypervibe.fr/plugin");

console.log("\n── Le plugin sous ses deux noms ──");
check("dans un manifeste public : trouvé sous l'ancien nom", pluginEntry({ plugins: [{ name: "autre" }, { name: "hypervibe", version: "3.4.39" }] })?.version === "3.4.39");
check("... sous le nouveau", pluginEntry({ plugins: [{ name: "hypervibe-code", version: "3.5.0" }] })?.version === "3.5.0");
check("... le nouveau d'abord quand les deux y sont, et rien quand aucun n'y est (ni sur un manifeste illisible)", pluginEntry({ plugins: [{ name: "hypervibe", version: "1" }, { name: "hypervibe-code", version: "2" }] })?.version === "2" && pluginEntry({ plugins: [{ name: "hypervibe-enterprise-admin" }] }) === null && pluginEntry(null) === null && pluginEntry({ plugins: "x" }) === null);
check("dans une archive : la racine se reconnaît sous l'un ou l'autre nom, jamais sous un troisième", archiveRoot(["hypervibe/.claude-plugin/plugin.json", "hypervibe/skills/a"]) === "hypervibe" && archiveRoot(["hypervibe-code/.claude-plugin/plugin.json"]) === "hypervibe-code" && archiveRoot(["autre/.claude-plugin/plugin.json"]) === null && archiveRoot([]) === null);

console.log("\n── Le script refuse une archive du nouveau nom, et ne touche à rien ──");
const work = mkdtempSync(join(tmpdir(), "hv-update-manual-"));
try {
  const installed = join(work, "poste", "hypervibe");
  mkdirSync(join(installed, ".claude-plugin"), { recursive: true });
  writeFileSync(join(installed, ".claude-plugin", "plugin.json"), JSON.stringify({ name: "hypervibe", version: "3.4.39" }));
  writeFileSync(join(installed, "temoin.txt"), "en place");

  const renamed = join(work, "nouveau.zip");
  writeFileSync(renamed, zip(pluginFiles("hypervibe-code", "3.5.0")));
  let r = run(["install", "--zip", renamed, "--plugin-dir", installed]);
  check("archive `hypervibe-code/` donnée par --zip : refusée (manual-install), avec la page de téléchargement", r.code === 1 && r.out?.ok === false && r.out.reason === "manual-install" && r.out.manualInstall === true && r.out.downloadPage === DOWNLOAD_PAGE, r.raw);
  check("... et l'installation en place n'a pas bougé (version, fichier témoin, aucune sauvegarde posée à côté)", JSON.parse(readFileSync(join(installed, ".claude-plugin", "plugin.json"), "utf8")).version === "3.4.39" && readFileSync(join(installed, "temoin.txt"), "utf8") === "en place" && !existsSync(`${installed}-backup-3.4.39`));

  const same = join(work, "corrective.zip");
  writeFileSync(same, zip(pluginFiles("hypervibe", "3.4.40")));
  r = run(["install", "--zip", same, "--plugin-dir", installed]);
  check("une corrective de la même ligne (`hypervibe/`, 3.4.40) s'installe toujours", r.code === 0 && r.out?.ok === true && r.out.version === "3.4.40" && r.out.oldVersion === "3.4.39", r.raw);
  check("... le dossier en place porte la nouvelle version", JSON.parse(readFileSync(join(installed, ".claude-plugin", "plugin.json"), "utf8")).version === "3.4.40");
} finally {
  rmSync(work, { recursive: true, force: true });
}

console.log("\n── Ce que tiennent le script et la skill ──");
const source = readFileSync(SCRIPT, "utf8");
const skill = readFileSync(join(ROOT, "skills", "update-hypervibe", "SKILL.md"), "utf8");
check("le script lit la version publiée sur le site d'abord, le dépôt public en repli, sous l'un ou l'autre nom", /fetch\(MANIFESTE_COURANT[\s\S]{0,400}fetch\(MANIFESTE_PUBLIC/.test(source) && /pluginEntry\(await reponse\.json\(\)\)/.test(source) && !/p\.name === "hypervibe"\)[\s\S]{0,80}aucune entree/.test(source));
check("`check` ne dit l'installation à la main qu'à une copie téléversée (une installation suivie par Claude Code suit le renommage du dépôt)", /install\.mode === "manuel" && mustInstallByHand\(locale, publiee\)/.test(source));
check("`download` refuse l'archive d'après le renommage avant de l'écrire sur le disque", source.indexOf('reason: "manual-install", version') > 0 && source.indexOf('reason: "manual-install", version') < source.indexOf("writeFileSync(fichier, buf)"));
check("la skill : sur `manualInstall`, jamais de téléchargement ni d'installation, les trois gestes, et rien de perdu", /`manualInstall: true`/.test(skill) && /Never download or install it from here/.test(skill) && /remove the Hypervibe plugin/.test(skill) && /`downloadPage`/.test(skill) && /run `\/start` once/.test(skill) && /nothing they built or configured is lost/.test(skill));
check("... placée avant la proposition de télécharger", skill.indexOf("`manualInstall: true`") < skill.indexOf("Shall I download and install it?"));

console.log(`\n${ok}/${ok + ko} vérifications`);
process.exit(ko ? 1 : 0);
