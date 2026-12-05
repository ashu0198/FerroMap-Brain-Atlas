import { describe, expect, it } from 'vitest';
import { layerQuery, parseGeneSet, regionsAboveThreshold, surfaceQuery } from './layers';

describe('parseGeneSet', () => {
  it('splits on commas, whitespace and newlines, uppercases and dedupes', () => {
    expect(parseGeneSet(' gpx4, acsl4\nGPX4\tslc7a11 ,, ')).toEqual(['GPX4', 'ACSL4', 'SLC7A11']);
  });

  it('caps at 500 genes', () => {
    const text = Array.from({ length: 600 }, (_, i) => `G${i}`).join(' ');
    expect(parseGeneSet(text)).toHaveLength(500);
  });
});

describe('layerQuery', () => {
  it('returns null for enrichment or missing inputs', () => {
    expect(layerQuery({ layer: 'enrichment', gene: 'GPX4' })).toBeNull();
    expect(layerQuery({ layer: 'geneset', geneSet: ' , ' })).toBeNull();
  });

  it('builds per-layer params', () => {
    expect(layerQuery({ layer: 'expression', gene: 'GPX4', disease: 'epilepsy' })).toBe('layer=expression&gene=GPX4');
    expect(layerQuery({ layer: 'geneset', geneSet: 'gpx4 acsl4' })).toBe('layer=geneset&genes=GPX4%2CACSL4');
    expect(layerQuery({ layer: 'atrophy', disease: 'epilepsy', gene: 'GPX4' })).toBe('layer=atrophy&disease=epilepsy');
    expect(layerQuery({ layer: 'iron', gene: 'GPX4' })).toBe('layer=iron');
  });
});

describe('surfaceQuery', () => {
  it('uses gene + categories for enrichment and layerQuery otherwise', () => {
    expect(surfaceQuery({ layer: 'enrichment', gene: 'GPX4', categories: ['driver', 'combined'] }))
      .toBe('layer=enrichment&gene=GPX4&categories=driver%2Ccombined');
    expect(surfaceQuery({ layer: 'enrichment', gene: 'GPX4', categories: [] })).toBeNull();
    expect(surfaceQuery({ layer: 'atrophy', disease: 'epilepsy', categories: ['driver'] })).toBe('layer=atrophy&disease=epilepsy');
  });
});

describe('regionsAboveThreshold', () => {
  it('keeps scores at or above the threshold', () => {
    expect(regionsAboveThreshold([{ score: 2 }, { score: 0.5 }], 1)).toEqual([{ score: 2 }]);
  });
});
