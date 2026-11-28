import { abs, readJson } from '../../../../scripts/lib.mjs';
import { listPacks } from '../core.mjs';

const ALIAS = { hotel: 'hospitality' };
const slug = (s) => s.toLowerCase().split('/')[0].trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

export default {
  name: 'industries list',
  summary: 'list industries from the registry sheet and mark which have an installable pack',
  usage: 'eba industries list [--json]',
  options: {},
  async run({ out }) {
    const sheets = readJson(abs('docs/source-xlsx/registry-sheets.json'));
    const [, ...rows] = sheets.Industries;
    const packs = new Set(listPacks());
    const items = rows.filter((r) => r[0]).map((r) => {
      const first = slug(r[0]); const id = ALIAS[first] || first;
      return { id, industry: r[0], roles: r[1], sheetStatus: r[4], pack: packs.has(id) };
    });
    for (const p of packs) if (!items.some((i) => i.id === p)) items.push({ id: p, industry: '(not in sheet)', roles: '', sheetStatus: '', pack: true });
    out.table(items.map((i) => ({ id: i.id, industry: i.industry, 'sheet-status': i.sheetStatus, pack: i.pack ? 'yes' : 'no' })), ['id', 'industry', 'sheet-status', 'pack']);
    return { industries: items };
  },
};
