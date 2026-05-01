export async function loadFerroData() {
  const safeFetch = async (url) => {
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(url);
      return await res.json();
    } catch (e) {
      console.error('Load error:', url, e);
      return null;
    }
  };

  return {
    regions: await safeFetch('/data/brain_region_ferroptosis.json'),
    genes: await safeFetch('/data/integrated_gene_ferroptosis_dataset.json'),
    mechanisms: await safeFetch('/data/ferroptosis_neurodegeneration_dataset.json'),
    disease: await safeFetch('/data/disease_mapping.json'),
    evidence: await safeFetch('/data/evidence_layer.json'),
    network: await safeFetch('/data/gene_network.json'),
    pathways: await safeFetch('/data/gene_pathways.json'),
    vulnerability: await safeFetch('/data/region_vulnerability.json'),
  };
}
