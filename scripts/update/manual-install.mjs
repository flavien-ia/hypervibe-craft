// manual-install.mjs - What the update says of a published version it must not install itself.
//
// From 3.5.0 the plugin is named `hypervibe-code`. A plugin cannot change its name through an
// update: Claude registers it under the name it was given, and replacing its files in place
// would leave a plugin that says one name on disk and another in the app. So a copy installed
// under the earlier name (`hypervibe`, every version up to 3.4.x) never installs 3.5.0 or later
// by itself: it says that the new version is installed by hand, once, and where to get it.
//
// No I/O here: the update script reads the network and the disk, this file only decides.

/** The first version published under the new name. */
export const FIRST_RENAMED_VERSION = "3.5.0";
/** The names the plugin has carried, the current one first. */
export const PLUGIN_NAMES = ["hypervibe-code", "hypervibe"];
/** Where a person downloads the plugin. */
export const DOWNLOAD_PAGE = "https://hypervibe.fr/plugin";

/** -1, 0 or 1, on dotted numbers ("3.4.38" < "3.5.0"); a missing part counts as 0. */
export function compareVersions(a, b) {
  const na = String(a ?? "").split(".").map((n) => parseInt(n, 10) || 0);
  const nb = String(b ?? "").split(".").map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(na.length, nb.length); i++) {
    if ((na[i] || 0) > (nb[i] || 0)) return 1;
    if ((na[i] || 0) < (nb[i] || 0)) return -1;
  }
  return 0;
}

/**
 * Whether the published version must be installed by hand from this copy: this copy is from
 * before the rename, and what is published is from after it.
 */
export function mustInstallByHand(localVersion, publishedVersion) {
  return compareVersions(localVersion, FIRST_RENAMED_VERSION) < 0 && compareVersions(publishedVersion, FIRST_RENAMED_VERSION) >= 0;
}

/** The plugin's entry in a marketplace manifest, under any of its names; null when it has none. */
export function pluginEntry(manifest) {
  const plugins = Array.isArray(manifest?.plugins) ? manifest.plugins : [];
  for (const name of PLUGIN_NAMES) {
    const found = plugins.find((p) => p?.name === name);
    if (found) return found;
  }
  return null;
}

/** The root folder of the plugin in an archive's list of paths, under any of its names; null when none. */
export function archiveRoot(paths) {
  const all = new Set(paths);
  return PLUGIN_NAMES.find((name) => all.has(`${name}/.claude-plugin/plugin.json`)) ?? null;
}
