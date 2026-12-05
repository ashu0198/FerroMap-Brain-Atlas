import { useState } from 'react';
import {
  Brain,
  Dna,
  FlaskConical,
  AlertTriangle,
  BookOpen,
  GitBranch,
  Route,
  Shield,
  ChevronRight,
  X,
} from 'lucide-react';
import { formatRegionName } from '../lib/brain';
import { doiUrl, pubmedUrl } from '../lib/knowledge';

function GeneDetailView({ gene, evidence, pathwayEntry, diseaseEntries, networkEdges }) {
  return (
    <div className="knowledge-detail">
      <div className="knowledge-detail__header" style={{
        '--kd-color': gene.category === 'driver' ? '#ff9b84' : gene.category === 'suppressor' ? '#6ccbb6' : '#f2c879'
      }}>
        <div className="knowledge-detail__badge">{gene.category}</div>
        <h3>{gene.gene}</h3>
        <span className="knowledge-detail__id">{gene.id}</span>
      </div>

      {gene.function_description && (
        <div className="knowledge-section">
          <h4><FlaskConical size={14} /> Function</h4>
          <p>{gene.function_description}</p>
        </div>
      )}

      {gene.molecular_mechanism && (
        <div className="knowledge-section">
          <h4><Dna size={14} /> Molecular Mechanism</h4>
          <p>{gene.molecular_mechanism}</p>
        </div>
      )}

      {gene.ferroptosis_role && (
        <div className="knowledge-section">
          <h4><AlertTriangle size={14} /> Ferroptosis Role</h4>
          <p>{gene.ferroptosis_role}</p>
        </div>
      )}

      {gene.pathways?.length > 0 && (
        <div className="knowledge-section">
          <h4><Route size={14} /> Pathways</h4>
          <div className="knowledge-tags">
            {gene.pathways.map((p) => <span key={p} className="knowledge-tag knowledge-tag--pathway">{p}</span>)}
          </div>
        </div>
      )}

      {gene.interaction_partners?.length > 0 && (
        <div className="knowledge-section">
          <h4><GitBranch size={14} /> Interaction Partners</h4>
          <div className="knowledge-tags">
            {gene.interaction_partners.map((p) => <span key={p} className="knowledge-tag knowledge-tag--partner">{p}</span>)}
          </div>
        </div>
      )}

      {gene.neurodegeneration_link && (
        <div className="knowledge-section">
          <h4><Brain size={14} /> Neurodegeneration Link</h4>
          <p>{gene.neurodegeneration_link}</p>
        </div>
      )}

      {gene.brain_relevance && (
        <div className="knowledge-section">
          <h4><Brain size={14} /> Brain Relevance</h4>
          <p>{gene.brain_relevance}</p>
        </div>
      )}

      {(gene.evidence || gene.confidence || gene.pmids?.length > 0) && (
        <div className="knowledge-section">
          <h4><BookOpen size={14} /> Catalog Evidence</h4>
          {gene.evidence && <p>{gene.evidence}</p>}
          {gene.confidence && <p className="knowledge-muted">Confidence: {gene.confidence}</p>}
          {gene.pmids?.length > 0 && (
            <div className="knowledge-tags">
              {gene.pmids.map((pmid) => (
                <a key={pmid} className="knowledge-tag" href={pubmedUrl(pmid)} target="_blank" rel="noreferrer">PMID {pmid}</a>
              ))}
            </div>
          )}
        </div>
      )}

      {gene.top_regions?.length > 0 && (
        <div className="knowledge-section">
          <h4><Brain size={14} /> Top Atlas Regions</h4>
          <p className="knowledge-muted">Region Z = region-level enrichment, not per-gene expression.</p>
          <div className="knowledge-edges">
            {gene.top_regions.map((row, i) => (
              <div key={i} className="knowledge-edge">
                <span>{formatRegionName(row.label)}{row.hemisphere ? ` (${row.hemisphere})` : ''}</span>
                <span className="knowledge-edge__type">{row.category}</span>
                <span>Region Z {Number(row.region_z).toFixed(2)}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {evidence && (
        <div className="knowledge-section">
          <h4><BookOpen size={14} /> Evidence</h4>
          <div className="knowledge-evidence-grid">
            <div className="knowledge-evidence-stat">
              <span>Strength</span>
              <strong>{evidence.evidence_strength}</strong>
            </div>
            <div className="knowledge-evidence-stat">
              <span>Papers</span>
              <strong>~{evidence.paper_count_estimate}</strong>
            </div>
            <div className="knowledge-evidence-stat">
              <span>Journal tier</span>
              <strong>{evidence.journal_tier}</strong>
            </div>
            <div className="knowledge-evidence-stat">
              <span>Ferroptosis papers</span>
              <strong>{evidence.ferroptosis_specific_papers}</strong>
            </div>
          </div>
          {evidence.top_papers?.some((paper) => paper.doi) && (
            <div className="knowledge-tags">
              {evidence.top_papers.filter((paper) => paper.doi).map((paper) => (
                <a key={paper.doi} className="knowledge-tag" href={doiUrl(paper.doi)} target="_blank" rel="noreferrer">
                  {paper.doi}{paper.journal ? ` (${paper.journal})` : ''}
                </a>
              ))}
            </div>
          )}
        </div>
      )}

      {pathwayEntry && (
        <div className="knowledge-section">
          <h4><Route size={14} /> Detailed Pathway</h4>
          <p>{pathwayEntry.mechanism}</p>
          {pathwayEntry.functional_role && <p className="knowledge-muted">{pathwayEntry.functional_role}</p>}
        </div>
      )}

      {diseaseEntries?.length > 0 && (
        <div className="knowledge-section">
          <h4><AlertTriangle size={14} /> Disease Associations</h4>
          {diseaseEntries.slice(0, 3).map((d, i) => (
            <div key={i} className="knowledge-disease-row">
              <strong>{d.entity} → {d.disease}</strong>
              <p>{d.mechanism?.slice(0, 200)}</p>
              {d.therapeutic_targets?.length > 0 && (
                <div className="knowledge-tags">
                  {d.therapeutic_targets.map((t) => (
                    <span key={t} className="knowledge-tag knowledge-tag--target">{t}</span>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {networkEdges?.length > 0 && (
        <div className="knowledge-section">
          <h4><GitBranch size={14} /> Network Edges ({networkEdges.length})</h4>
          <div className="knowledge-edges">
            {networkEdges.slice(0, 6).map((e, i) => (
              <div key={i} className="knowledge-edge">
                <span>{e.source}</span>
                <span className="knowledge-edge__arrow">→</span>
                <span>{e.target}</span>
                <span className="knowledge-edge__type">{e.interaction_type || e.interaction}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function RegionDetailView({ region, vulnerability }) {
  return (
    <div className="knowledge-detail">
      <div className="knowledge-detail__header" style={{ '--kd-color': '#74b8ff' }}>
        <div className="knowledge-detail__badge">region</div>
        <h3>{region.region}</h3>
        <span className="knowledge-detail__id">{region.acronym} · {region.parent_structure}</span>
      </div>

      {region.functions?.length > 0 && (
        <div className="knowledge-section">
          <h4><Brain size={14} /> Functions</h4>
          <div className="knowledge-tags">
            {region.functions.map((f) => <span key={f} className="knowledge-tag knowledge-tag--function">{f.replace(/_/g, ' ')}</span>)}
          </div>
        </div>
      )}

      <div className="knowledge-section">
        <h4><FlaskConical size={14} /> Biological Characteristics</h4>
        <p>{region.biological_characteristics}</p>
      </div>

      <div className="knowledge-section">
        <h4><AlertTriangle size={14} /> Ferroptosis Relevance</h4>
        <p>{region.ferroptosis_relevance}</p>
      </div>

      {region.associated_diseases?.length > 0 && (
        <div className="knowledge-section">
          <h4><Shield size={14} /> Associated Diseases</h4>
          <div className="knowledge-tags">
            {region.associated_diseases.map((d) => <span key={d} className="knowledge-tag knowledge-tag--disease">{d}</span>)}
          </div>
        </div>
      )}

      {vulnerability && (
        <div className="knowledge-section">
          <h4><AlertTriangle size={14} /> Vulnerability Profile</h4>
          <div className="knowledge-evidence-grid">
            <div className="knowledge-evidence-stat">
              <span>Vulnerability</span>
              <strong>{vulnerability.vulnerability_score}</strong>
            </div>
            <div className="knowledge-evidence-stat">
              <span>Risk tier</span>
              <strong>{vulnerability.risk_tier}</strong>
            </div>
            <div className="knowledge-evidence-stat">
              <span>Iron load</span>
              <strong>{vulnerability.iron_load_index}</strong>
            </div>
            <div className="knowledge-evidence-stat">
              <span>PUFA content</span>
              <strong>{vulnerability.pufa_content_index}</strong>
            </div>
            <div className="knowledge-evidence-stat">
              <span>GSH buffering</span>
              <strong>{vulnerability.gsh_buffering_index}</strong>
            </div>
          </div>
          {vulnerability.mechanistic_explanation && (
            <p className="knowledge-muted">{vulnerability.mechanistic_explanation}</p>
          )}
        </div>
      )}
    </div>
  );
}

export default function KnowledgeExplorer({ data, searchResults, activeView, onViewChange }) {
  const [expandedRegionIdx, setExpandedRegionIdx] = useState(null);
  const [expandedGeneIdx, setExpandedGeneIdx] = useState(null);

  if (!data) return null;

  // Gene detail from search
  if (searchResults?.gene) {
    const gene = searchResults.gene;
    const evidence = data.evidence?.find((e) => e.gene?.toUpperCase() === gene.gene?.toUpperCase());
    const pathwayEntry = data.pathways?.find((p) => p.gene?.toUpperCase() === gene.gene?.toUpperCase());
    const diseaseEntries = data.disease?.filter((d) => d.linked_genes?.some((g) => g.toUpperCase() === gene.gene?.toUpperCase()));
    const networkEdges = data.network?.filter((e) =>
      e.source?.toUpperCase() === gene.gene?.toUpperCase() || e.target?.toUpperCase() === gene.gene?.toUpperCase());

    return <GeneDetailView gene={gene} evidence={evidence} pathwayEntry={pathwayEntry} diseaseEntries={diseaseEntries} networkEdges={networkEdges} />;
  }

  // Region detail from search
  if (searchResults?.region) {
    const region = searchResults.region;
    const vuln = data.vulnerability?.find((v) =>
      v.abbreviation?.toLowerCase() === region.acronym?.toLowerCase() ||
      v.region?.toLowerCase().includes(region.region?.toLowerCase()));
    return <RegionDetailView region={region} vulnerability={vuln} />;
  }

  if (activeView === 'network') {
    return (
      <div className="knowledge-list">
        <h3 className="knowledge-list__title"><GitBranch size={16} /> Gene Network</h3>
        {(data.network || []).map((edge, i) => (
          <div key={i} className="pathway-card">
            <div className="pathway-card__header">
              <strong>{edge?.source || 'Unknown source'}</strong>
              <span className="knowledge-tag">{edge?.interaction_type || edge?.interaction || 'interaction'}</span>
            </div>
            <p>{edge?.target || 'Unknown target'}</p>
          </div>
        ))}
      </div>
    );
  }

  // Browser views
  if (activeView === 'regions') {
    return (
      <div className="knowledge-list">
        <h3 className="knowledge-list__title"><Brain size={16} /> Brain Regions</h3>
        {(data.regions || []).map((r, i) => (
          <div key={i} className={`knowledge-list-item ${expandedRegionIdx === i ? 'is-expanded' : ''}`}>
            <button className="knowledge-list-item__header" onClick={() => setExpandedRegionIdx(expandedRegionIdx === i ? null : i)}>
              <div>
                <strong>{r.region}</strong>
                <span>{r.acronym} · {r.parent_structure}</span>
              </div>
              <ChevronRight size={14} className={`knowledge-list-item__chevron ${expandedRegionIdx === i ? 'is-open' : ''}`} />
            </button>
            {expandedRegionIdx === i && (
              <RegionDetailView
                region={r}
                vulnerability={data.vulnerability?.find(
                  (v) => v.abbreviation?.toLowerCase() === r.acronym?.toLowerCase()
                    || v.region?.toLowerCase().includes(r.region?.toLowerCase())
                )}
              />
            )}
          </div>
        ))}
      </div>
    );
  }

  if (activeView === 'genes') {
    return (
      <div className="knowledge-list">
        <h3 className="knowledge-list__title"><Dna size={16} /> Ferroptosis Genes</h3>
        {(data.genes || []).map((g, i) => (
          <div key={i} className={`knowledge-list-item ${expandedGeneIdx === i ? 'is-expanded' : ''}`}>
            <button className="knowledge-list-item__header" onClick={() => setExpandedGeneIdx(expandedGeneIdx === i ? null : i)}>
              <div>
                <strong>{g.gene}</strong>
                <span className="knowledge-tag" style={{
                  background: g.category === 'driver' ? 'rgba(255,155,132,0.18)' : g.category === 'suppressor' ? 'rgba(108,203,182,0.18)' : 'rgba(242,200,121,0.22)',
                  color: g.category === 'driver' ? '#c5604a' : g.category === 'suppressor' ? '#3a8c74' : '#9a7a2e',
                }}>{g.category}</span>
              </div>
              <ChevronRight size={14} className={`knowledge-list-item__chevron ${expandedGeneIdx === i ? 'is-open' : ''}`} />
            </button>
            {expandedGeneIdx === i && (
              <GeneDetailView
                gene={g}
                evidence={data.evidence?.find((e) => e.gene?.toUpperCase() === g.gene?.toUpperCase())}
                pathwayEntry={data.pathways?.find((p) => p.gene?.toUpperCase() === g.gene?.toUpperCase())}
                diseaseEntries={data.disease?.filter((d) => d.linked_genes?.some((l) => l.toUpperCase() === g.gene?.toUpperCase()))}
                networkEdges={data.network?.filter((e) => e.source?.toUpperCase() === g.gene?.toUpperCase() || e.target?.toUpperCase() === g.gene?.toUpperCase())}
              />
            )}
          </div>
        ))}
      </div>
    );
  }

  if (activeView === 'vulnerability') {
    return (
      <div className="knowledge-list">
        <h3 className="knowledge-list__title"><AlertTriangle size={16} /> Region Vulnerability</h3>
        <div className="vulnerability-grid">
          {(data.vulnerability || [])
            .sort((a, b) => b.vulnerability_score - a.vulnerability_score)
            .map((v, i) => (
              <div key={i} className="vulnerability-card" style={{
                '--vuln-intensity': Math.min(1, v.vulnerability_score / 10),
              }}>
                <div className="vulnerability-card__header">
                  <strong>{v.region}</strong>
                  <span className={`vulnerability-card__tier vulnerability-card__tier--${v.risk_tier?.toLowerCase()}`}>
                    {v.risk_tier}
                  </span>
                </div>
                <div className="vulnerability-card__score">
                  <div className="vulnerability-card__bar">
                    <div style={{ width: `${Math.min(100, v.vulnerability_score * 10)}%` }} />
                  </div>
                  <span>{v.vulnerability_score}</span>
                </div>
                <div className="vulnerability-card__metrics">
                  <div><span>Iron</span><strong>{v.iron_load_index}</strong></div>
                  <div><span>PUFA</span><strong>{v.pufa_content_index}</strong></div>
                  <div><span>GSH</span><strong>{v.gsh_buffering_index}</strong></div>
                </div>
                <p className="vulnerability-card__explanation">{v.mechanistic_explanation?.slice(0, 150)}...</p>
                <div className="knowledge-tags">
                  {(v.top_driver_genes || []).slice(0, 3).map((g) => (
                    <span key={g} className="knowledge-tag knowledge-tag--pathway">{g}</span>
                  ))}
                </div>
              </div>
            ))}
        </div>
      </div>
    );
  }

  if (activeView === 'pathways') {
    return (
      <div className="knowledge-list">
        <h3 className="knowledge-list__title"><Route size={16} /> Gene Pathways</h3>
        {(data.pathways || []).map((p, i) => (
          <div key={i} className="pathway-card">
            <div className="pathway-card__header">
              <strong>{p.gene}</strong>
              <span className="knowledge-tag" style={{
                background: p.category === 'driver' ? 'rgba(255,155,132,0.18)' : p.category === 'suppressor' ? 'rgba(108,203,182,0.18)' : 'rgba(242,200,121,0.22)',
              }}>{p.category}</span>
            </div>
            <div className="knowledge-tags">
              {(p.pathways || []).map((pw) => (
                <span key={pw} className="knowledge-tag knowledge-tag--pathway">{pw}</span>
              ))}
            </div>
            <p>{p.mechanism}</p>
            {p.functional_role && <p className="knowledge-muted">{p.functional_role}</p>}
          </div>
        ))}
      </div>
    );
  }

  return null;
}
