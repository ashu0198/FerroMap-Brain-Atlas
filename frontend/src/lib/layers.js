export const ENRICHMENT_LAYER = 'enrichment';
export const LAYER_IDS = [ENRICHMENT_LAYER, 'expression', 'geneset', 'iron', 'atrophy'];
export const MAX_GENE_SET = 500;

// Unique uppercase symbols split on commas/whitespace; capped like the backend.
export function parseGeneSet(text) {
  const genes = new Set();
  String(text || '').split(/[\s,;]+/).forEach((token) => {
    const gene = token.trim().toUpperCase();
    if (gene && genes.size < MAX_GENE_SET) genes.add(gene);
  });
  return Array.from(genes);
}

// Query string for /layer, /layer-map; null when the layer lacks its required input.
export function layerQuery({ layer, gene, geneSet, disease }) {
  if (!layer || layer === ENRICHMENT_LAYER) return null;
  const params = new URLSearchParams({ layer });
  if (layer === 'expression') {
    if (!gene) return null;
    params.set('gene', gene);
  } else if (layer === 'geneset') {
    const genes = parseGeneSet(geneSet);
    if (!genes.length) return null;
    params.set('genes', genes.join(','));
  } else if (layer === 'atrophy') {
    if (!disease) return null;
    params.set('disease', disease);
  }
  return params.toString();
}

// Query string for /surface: enrichment needs the gene and active categories; other layers reuse layerQuery.
export function surfaceQuery({ layer, gene, geneSet, disease, categories = [] }) {
  if (layer && layer !== ENRICHMENT_LAYER) return layerQuery({ layer, gene, geneSet, disease });
  if (!gene || !categories.length) return null;
  return new URLSearchParams({ layer: ENRICHMENT_LAYER, gene, categories: categories.join(',') }).toString();
}

export function regionsAboveThreshold(regions, threshold) {
  return (regions || []).filter((region) => Number(region.score) >= threshold);
}
