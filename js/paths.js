// Work out where imported files belong inside the vault.
//
// Browsers report a picked folder's files as "relative paths", but not all of
// them include the picked folder's own name at the start (iCloud and other
// synced folders on Windows can leave it out). So rather than always dropping
// the first part, find the vault's root:
//   1. the folder that holds Obsidian's ".obsidian" settings folder, or
//   2. failing that, the leading folders that every file has in common.
// Returns a list of vault paths (same order as the input), or null for files
// to skip (hidden files and anything outside the root).

const parts = p => p.replace(/\\/g, '/').split('/').filter(Boolean);

export function vaultRoot(relPaths) {
  const split = relPaths.map(parts);
  // 1. Folders that hold a .obsidian folder; pick the one holding the most notes.
  const roots = new Map();
  for (const s of split) {
    const i = s.indexOf('.obsidian');
    if (i >= 0 && i < s.length - 1) roots.set(s.slice(0, i).join('/'), s.slice(0, i));
  }
  if (roots.size) {
    const count = r => split.filter(s => r.every((x, j) => s[j] === x) && /\.md$/i.test(s.at(-1))).length;
    return [...roots.values()].sort((a, b) => count(b) - count(a) || b.length - a.length)[0];
  }
  // 2. Leading folders shared by every file (never the file name itself).
  const files = split.filter(s => s.length);
  if (!files.length) return [];
  const common = [];
  for (let j = 0; ; j++) {
    const x = files[0][j];
    if (x === undefined || files.some(s => j >= s.length - 1 || s[j] !== x)) break;
    common.push(x);
  }
  return common;
}

export function importPaths(relPaths) {
  const root = vaultRoot(relPaths);
  return relPaths.map(p => {
    const s = parts(p);
    if (!root.every((x, j) => s[j] === x)) return null; // outside the vault
    const rest = s.slice(root.length);
    if (!rest.length || rest.some(x => x.startsWith('.'))) return null; // .obsidian, .trash, hidden files
    return rest.join('/');
  });
}
