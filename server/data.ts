import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { buildDataset, unavailableDataset } from '../src/domain/dataset.ts';

export async function loadDataset(source = new URL('../data/service-usage.json', import.meta.url)) {
  let contents: Buffer;
  try { contents = await readFile(source); }
  catch (error) {
    const code = error instanceof Error && 'code' in error ? String(error.code) : 'unknown read error';
    return unavailableDataset('unavailable', `Source file could not be read (${code}).`);
  }
  const revision = createHash('sha256').update(contents).digest('hex');
  return buildDataset(contents.toString('utf8'), revision);
}
