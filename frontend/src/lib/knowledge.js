import { formatRegionName } from './brain';

/**
 * Search the local knowledge base (see utils/loadFerroData.js) across genes, regions, mechanisms and layers.
 */
export function searchFerroMap(data, rawQuery) {
  if (!data || !rawQuery) return null;

  const q = rawQuery.trim().toLowerCase();
  if (!q) return null;

  const results = {
    gene: null,
    region: null,
    mechanism: null,
    vulnerability: null,
    disease: [],
    evidence: null,
    pathwayEntry: null,
    networkEdges: [],
  };

  // Gene match
  if (data.genes) {
    results.gene = data.genes.find(
      (g) => g.gene?.toLowerCase() === q || g.id?.toLowerCase() === q,
    ) || null;
  }

  // Region match
  if (data.regions) {
    results.region = data.regions.find(
      (r) =>
        r.region?.toLowerCase().includes(q) ||
        r.acronym?.toLowerCase() === q,
    ) || null;
  }

  // Mechanism match
  if (data.mechanisms) {
    results.mechanism = data.mechanisms.find(
      (m) =>
        m.title?.toLowerCase().includes(q) ||
        m.key_genes_proteins?.some((g) => g.toLowerCase() === q),
    ) || null;
  }

  // Vulnerability match
  if (data.vulnerability) {
    results.vulnerability = data.vulnerability.find(
      (v) =>
        v.region?.toLowerCase().includes(q) ||
        v.abbreviation?.toLowerCase() === q,
    ) || null;
  }

  // Disease match
  if (data.disease) {
    results.disease = data.disease.filter(
      (d) =>
        d.entity?.toLowerCase().includes(q) ||
        d.disease?.toLowerCase().includes(q) ||
        d.linked_genes?.some((g) => g.toLowerCase() === q),
    );
  }

  // Evidence match
  if (data.evidence) {
    results.evidence = data.evidence.find(
      (e) => e.gene?.toLowerCase() === q,
    ) || null;
  }

  // Pathway match
  if (data.pathways) {
    results.pathwayEntry = data.pathways.find(
      (p) => p.gene?.toLowerCase() === q,
    ) || null;
  }

  // Network edges
  if (data.network) {
    results.networkEdges = data.network.filter(
      (e) =>
        e.source?.toLowerCase() === q || e.target?.toLowerCase() === q,
    );
  }

  return results;
}

/**
 * AI-style contextual answer generator from loaded datasets.
 */
export function generateAIAnswer(data, rawQuery) {
  if (!data || !rawQuery) return 'Please enter a question about ferroptosis, a gene, or a brain region.';

  const results = searchFerroMap(data, rawQuery);
  if (!results) return 'No matching information found in the FerroMap knowledge base.';

  const parts = [];

  if (results.gene) {
    const g = results.gene;
    parts.push(`**${g.gene}** (${g.category})`);
    parts.push(g.function_description);
    if (g.ferroptosis_role) parts.push(`**Ferroptosis role:** ${g.ferroptosis_role}`);
    if (g.neurodegeneration_link) parts.push(`**Neurodegeneration link:** ${g.neurodegeneration_link}`);
    if (g.pathways?.length) parts.push(`**Pathways:** ${g.pathways.join(', ')}`);
    if (g.interaction_partners?.length) parts.push(`**Interaction partners:** ${g.interaction_partners.join(', ')}`);
  }

  if (results.region) {
    const r = results.region;
    parts.push(`**Brain region: ${r.region}** (${r.acronym})`);
    parts.push(`Parent structure: ${r.parent_structure}`);
    if (r.functions?.length) parts.push(`Functions: ${r.functions.join(', ')}`);
    if (r.ferroptosis_relevance) parts.push(`**Ferroptosis relevance:** ${r.ferroptosis_relevance}`);
    if (r.associated_diseases?.length) parts.push(`Associated diseases: ${r.associated_diseases.join(', ')}`);
  }

  if (results.vulnerability) {
    const v = results.vulnerability;
    parts.push(`**${v.region} vulnerability:** Score ${v.vulnerability_score} (${v.risk_tier})`);
    if (v.mechanistic_explanation) parts.push(v.mechanistic_explanation);
  }

  if (results.mechanism && !results.gene) {
    const m = results.mechanism;
    parts.push(`**${m.title}**`);
    parts.push(m.content?.slice(0, 400) + '...');
  }

  if (results.evidence) {
    const e = results.evidence;
    parts.push(`**Evidence level:** ${e.evidence_strength} — ~${e.paper_count_estimate} papers, tier ${e.journal_tier}`);
  }

  if (results.pathwayEntry) {
    const p = results.pathwayEntry;
    parts.push(`**Pathway membership:** ${p.pathways?.join(', ')}`);
    if (p.mechanism) parts.push(`Mechanism: ${p.mechanism}`);
  }

  if (results.disease.length) {
    parts.push('**Disease associations:**');
    results.disease.slice(0, 3).forEach((d) => {
      parts.push(`- ${d.entity} → ${d.disease}: ${d.mechanism?.slice(0, 150)}...`);
    });
  }

  if (results.networkEdges.length) {
    parts.push(`**Network interactions:** ${results.networkEdges.length} direct edges`);
    results.networkEdges.slice(0, 4).forEach((e) => {
      parts.push(`- ${e.source} ↔ ${e.target} (${e.interaction_type || e.interaction})`);
    });
  }

  return parts.length
    ? parts.join('\n\n')
    : `No specific information found for "${rawQuery}". Try searching for a gene symbol (e.g. GPX4), brain region (e.g. Hippocampus), or pathway.`;
}

export function hasMeaningfulSearchResults(results) {
  if (!results) return false;

  return Boolean(
    results.gene
    || results.region
    || results.mechanism
    || results.vulnerability
    || results.evidence
    || results.pathwayEntry
    || (Array.isArray(results.disease) && results.disease.length)
    || (Array.isArray(results.networkEdges) && results.networkEdges.length),
  );
}

/**
 * Answer from the atlas `/gene/details` payload when the local knowledge base has no match.
 */
export function formatAtlasAnswer(details) {
  const parts = [`**${details.gene}** (atlas gene${details.ferr_categories?.length ? `, ${details.ferr_categories.join(', ')}` : ''})`];
  if (details.pathways?.length) parts.push(`**Pathways:** ${details.pathways.join(', ')}`);
  if (details.evidence) parts.push(`**Evidence:** ${details.evidence.slice(0, 400)}${details.evidence.length > 400 ? '...' : ''}`);
  if (details.pmids?.length) parts.push(`**PMIDs:** ${details.pmids.join(', ')}`);
  if (details.top_regions?.length) {
    parts.push('**Top regions** (Region Z = region-level enrichment, not per-gene expression):');
    details.top_regions.slice(0, 5).forEach((row) => {
      parts.push(`- ${formatRegionName(row.atlas_region)}${row.hemisphere ? ` (${row.hemisphere})` : ''}, ${row.category}: Region Z ${Number(row.z_score).toFixed(2)}`);
    });
  }
  return parts.join('\n\n');
}
