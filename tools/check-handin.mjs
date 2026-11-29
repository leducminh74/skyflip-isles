// Local hand-in check: runs the vendored kit's own readers over game/ and
// verifies what the scorer verifies — that every static import resolves inside
// game/, that screenshots and game files fit the caps, and that
// out/dossier.json is byte-for-byte what buildDossier writes.
//   node tools/check-handin.mjs [outDir]
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import {
  buildDossier,
  htmlFacts,
  importMapOf,
  importOrder,
  isRelativeSpecifier,
  mappedSpecifier,
  readGameTree,
  resolveGamePath,
  sourceImports,
} from '../vendor/makefun-game.ts';

const out = process.argv[2] ?? 'out';
const caps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

const problems = [];
const fail = (message) => problems.push(message);

const tree = readGameTree('game', caps);
const sources = tree.files
  .filter((file) => file.cls === 'source')
  .map((file) => ({ path: file.path, bytes: new Uint8Array(readFileSync(join('game', file.path))) }));
const text = new Map(sources.map((source) => [source.path, Buffer.from(source.bytes).toString('utf8')]));
const gamePaths = new Set(tree.files.map((file) => file.path));

const facts = htmlFacts(text.get('index.html') ?? '');
const mapRead = importMapOf(facts);
if (mapRead.error) fail(`import map: ${mapRead.error}`);
for (const path of importOrder(sources, facts)) {
  for (const specifier of sourceImports(text.get(path) ?? '')) {
    const target = isRelativeSpecifier(specifier)
      ? resolveGamePath(specifier, path)
      : resolveGamePath(mappedSpecifier(mapRead.map, specifier, path) ?? '', 'index.html');
    if (target === null || !gamePaths.has(target)) {
      fail(`${path}: import "${specifier}" does not resolve to a file under game/`);
    }
  }
}

const screenshots = statSync(`${out}/screenshots`).isDirectory()
  ? new Set(readdirSync(`${out}/screenshots`))
  : new Set();
if (screenshots.size < 3 || screenshots.size > caps.screenshots.max) {
  fail(`screenshots: ${screenshots.size} files, expected 3-${caps.screenshots.max}`);
}
for (const name of screenshots) {
  const file = `${out}/screenshots/${name}`;
  const size = statSync(file).size;
  const magic = readFileSync(file).subarray(0, 2);
  const image = (magic[0] === 0xff && magic[1] === 0xd8) || (magic[0] === 0x89 && magic[1] === 0x50);
  if (!image) fail(`${file}: not PNG or JPEG`);
  if (size > caps.screenshots.max_bytes) fail(`${file}: ${size} bytes, over ${caps.screenshots.max_bytes}`);
}

let dossier = null;
try {
  dossier = buildDossier(out, caps);
} catch (error) {
  fail(`buildDossier refused the hand-in: ${error.message}`);
}
if (dossier !== null) {
  const written = readFileSync(join(out, 'dossier.json'));
  if (!written.equals(dossier)) fail('out/dossier.json is not what buildDossier writes: rerun node main.ts');
}

console.log(`game/: ${tree.count} entries, ${tree.totalBytes} bytes, ${sources.length} sources`);
console.log(`screenshots: ${screenshots.size}`);
if (problems.length) {
  for (const problem of problems) console.log(`FAIL ${problem}`);
  process.exit(1);
}
console.log('PASS hand-in matches the kit: imports resolve, caps hold, dossier is fresh');
