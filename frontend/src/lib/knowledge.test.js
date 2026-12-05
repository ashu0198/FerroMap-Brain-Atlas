import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { generateAIAnswer, hasMeaningfulSearchResults, searchFerroMap } from './knowledge';
import { mergeGenes } from '../utils/loadFerroData';

const read = (file) => {
  const json = JSON.parse(readFileSync(new URL(`../../public/data/${file}`, import.meta.url), 'utf8'));
  return Array.isArray(json) ? json : json.entries;
};

// Same files and keys as utils/loadFerroData.js.
const data = {
  regions: read('brain_region_ferroptosis.json'),
  genes: mergeGenes(read('integrated_gene_ferroptosis_dataset.json'), read('atlas_gene_knowledge.json')),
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

describe('generated knowledge base', () => {
  it('answers a catalog-only gene with Region Z rows', () => {
    const text = generateAIAnswer(data, 'PEX12');
    expect(text).toContain('**PEX12** (combined; driver)');
    expect(text).toMatch(/- Nucleus accumbens \(R\), combined: Region Z \d+\.\d{2}/);
    expect(text).not.toContain('undefined');
  });

  it('links PMIDs to PubMed and omits empty catalog fields', () => {
    const genes = [{ gene: 'TESTG', category: 'driver', evidence: '', confidence: '', pmids: ['12345'], top_regions: [] }];
    const text = generateAIAnswer({ genes }, 'TESTG');
    expect(text).toContain('[PMID 12345](https://pubmed.ncbi.nlm.nih.gov/12345/)');
    expect(text).not.toMatch(/Evidence:|Confidence:/);
  });

  it('keeps curated GPX4 text and links its DOIs', () => {
    const text = generateAIAnswer(data, 'GPX4');
    expect(text).toContain('**GPX4** (suppressor)');
    expect(text).toContain(data.genes.find((g) => g.gene === 'GPX4' && g.function_description).function_description);
    expect(text).toContain('[10.1016/j.cell.2012.09.050](https://doi.org/10.1016/j.cell.2012.09.050) (Cell)');
  });
});
