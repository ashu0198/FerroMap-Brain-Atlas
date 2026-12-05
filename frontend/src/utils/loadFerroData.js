const DATA_FILES = {
  regions: 'brain_region_ferroptosis.json',
  genes: 'integrated_gene_ferroptosis_dataset.json',
  mechanisms: 'ferroptosis_neurodegeneration_dataset.json',
  disease: 'disease_mapping.json',
  evidence: 'evidence_layer.json',
  network: 'gene_network.json',
  pathways: 'gene_pathways.json',
  vulnerability: 'region_vulnerability.json',
  atlasGenes: 'atlas_gene_knowledge.json',
};

export async function loadFerroData() {
  const entries = await Promise.all(
    Object.entries(DATA_FILES).map(async ([key, file]) => {
      try {
        const res = await fetch(`/data/${file}`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = await res.json();
        // brain_region_ferroptosis.json wraps its rows in { entries }; every other file is a bare array.
        return [key, Array.isArray(json) ? json : json?.entries ?? []];
      } catch (error) {
        console.error('Load error:', file, error);
        return [key, []];
      }
    }),
  );

  const { atlasGenes, ...data } = Object.fromEntries(entries);
  return { ...data, genes: mergeGenes(data.genes, atlasGenes) };
}

// Generated catalog/atlas entries cover every gene; curated fields win on shared symbols.
export function mergeGenes(curated, generated) {
  const bySymbol = new Map(generated.map((entry) => [entry.gene, entry]));
  curated.forEach((entry) => bySymbol.set(entry.gene, { ...bySymbol.get(entry.gene), ...entry }));
  return [...bySymbol.values()];
}
