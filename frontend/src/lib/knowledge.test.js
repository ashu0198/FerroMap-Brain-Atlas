import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { formatAtlasAnswer, generateAIAnswer, hasMeaningfulSearchResults, searchFerroMap } from './knowledge';

const read = (file) => {
  const json = JSON.parse(readFileSync(new URL(`../../public/data/${file}`, import.meta.url), 'utf8'));
  return Array.isArray(json) ? json : json.entries;
};

// Same files and keys as utils/loadFerroData.js.
const data = {
  regions: read('brain_region_ferroptosis.json'),
  genes: read('integrated_gene_ferroptosis_dataset.json'),
  mechanisms: read('ferroptosis_neurodegeneration_dataset.json'),
  disease: read('disease_mapping.json'),
  evidence: read('evidence_layer.json'),
  network: read('gene_network.json'),
  pathways: read('gene_pathways.json'),
  vulnerability: read('region_vulnerability.json'),
};

describe('generateAIAnswer', () => {
  it('answers GPX4 from the local knowledge base', () => {
    expect(generateAIAnswer(data, 'GPX4')).toContain('**GPX4**');
  });

  it('falls back to a hint when nothing matches', () => {
    const query = 'zzqx-not-a-term';
    expect(hasMeaningfulSearchResults(searchFerroMap(data, query))).toBe(false);
    expect(generateAIAnswer(data, query)).toMatch(/^No specific information found/);
  });
});

describe('formatAtlasAnswer', () => {
  it('labels atlas values as Region Z', () => {
    const text = formatAtlasAnswer({
      gene: 'ACSL4',
      pathways: ['PUFA'],
      top_regions: [{ atlas_region: 'insula', hemisphere: 'L', category: 'driver', z_score: 2.5 }],
    });
    expect(text).toContain('Insula (L), driver: Region Z 2.50');
  });
});
