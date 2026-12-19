import { readFile, rename, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { auditData } from './audit-data.mjs';

const { values } = parseArgs({
  options: { 'pages-dir': { type: 'string' }, 'fetched-at': { type: 'string' } },
});
const api = 'https://anapioficeandfire.com/api';
const pageSize = 50;

async function loadPage(entity, page) {
  // Cached API pages make it possible to rebuild the same snapshot and audit offline.
  if (values['pages-dir']) {
    const file = `${values['pages-dir']}/${entity}-${page}.json`;
    return { rows: JSON.parse(await readFile(file, 'utf8')), links: '' };
  }

  const url = `${api}/${entity}?page=${page}&pageSize=${pageSize}`;
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(15_000) });
      if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
      return { rows: await response.json(), links: response.headers.get('link') ?? '' };
    } catch (error) {
      if (attempt >= 2) throw error;
      await new Promise((resolve) => setTimeout(resolve, 750 * (attempt + 1)));
    }
  }
}

async function loadEntity(entity) {
  const first = await loadPage(entity, 1);
  if (!Array.isArray(first.rows) || !first.rows.length) throw new Error(`Empty ${entity} collection`);
  const all = [...first.rows];
  const last = Number(first.links.match(/<[^>]*[?&]page=(\d+)[^>]*>;\s*rel="last"/i)?.[1]);
  // Use the API Link header for bounded concurrent batches, or page sequentially until a short page.
  if (last) {
    for (let page = 2; page <= last; page += 6) {
      const batch = await Promise.all(
        Array.from({ length: Math.min(6, last - page + 1) }, (_, i) => loadPage(entity, page + i)),
      );
      for (const { rows } of batch) {
        if (!Array.isArray(rows) || !rows.length) throw new Error(`Missing ${entity} page`);
        all.push(...rows);
      }
    }
  } else {
    let rows = first.rows;
    for (let page = 2; rows.length === pageSize; page++) {
      ({ rows } = await loadPage(entity, page));
      if (!Array.isArray(rows)) throw new Error(`Invalid ${entity} page ${page}`);
      if (rows.length && rows[0].url === first.rows[0].url) {
        throw new Error(`The ${entity} endpoint repeated page one`);
      }
      all.push(...rows);
    }
  }
  const urls = new Set(all.map((row) => row.url?.match(/\/\d+\/?$/)?.[0]));
  if (urls.has(undefined) || all.length !== urls.size) throw new Error(`Invalid or repeated IDs in ${entity}`);
  return all;
}

const [characters, houses] = await Promise.all([loadEntity('characters'), loadEntity('houses')]);
const audit = auditData(characters, houses, values['fetched-at'] ?? new Date().toISOString().slice(0, 10));
const outputs = { characters, houses, audit };
// Stage every output before replacing the bundled files so a failed write leaves the originals available.
await Promise.all(Object.entries(outputs).map(([name, data]) => writeFile(
  new URL(`../public/data/.${name}.json.tmp`, import.meta.url),
  JSON.stringify(data) + '\n',
)));
for (const name of Object.keys(outputs)) {
  await rename(
    new URL(`../public/data/.${name}.json.tmp`, import.meta.url),
    new URL(`../public/data/${name}.json`, import.meta.url),
  );
}
console.log(`Saved ${characters.length} characters and ${houses.length} houses from An API of Ice and Fire.`);
