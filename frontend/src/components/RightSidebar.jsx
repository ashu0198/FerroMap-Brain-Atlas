import { useEffect, useMemo, useState } from 'react';
import { Activity, Flame, Shield } from 'lucide-react';
import { API_BASE, GENE_GROUP_ORDER, GROUP_META } from '../constants';
import GeneNetworkPanel from './GeneNetworkPanel';
import { readJson } from '../hooks/useFerroAtlas';
import { formatRegionName } from '../lib/brain';

const regionKey = (row) => `${row.atlas_region}|${row.hemisphere || ''}`;

// Highest Region Z per (region, hemisphere); a gene can appear in one region under several classes.
function maxZByRegion(rows) {
  const byRegion = new Map();
  rows.forEach((row) => {
    const key = regionKey(row);
    byRegion.set(key, Math.max(byRegion.get(key) ?? -Infinity, Number(row.z_score)));
  });
  return byRegion;
}

const GROUP_ICONS = {
  driver: Flame,
  suppressor: Shield,
  marker: Activity,
};

const fmt = (value, digits = 2) => Number(value).toFixed(digits);

// Iron, ENIGMA atrophy and the current gene's AHBA expression for one DK region (`/region` profile).
function RegionProfile({ profile, gene }) {
  if (!profile) return null;
  const { iron, atrophy = [], expression } = profile;
  return (
    <div className="region-profile">
      <div className="inline-metadata">
        <span>Iron (QSM)</span>
        <strong>{iron ? `${fmt(iron.value, 3)}${iron.unit ? ` ${iron.unit}` : ''} · z ${fmt(iron.score)}` : 'No data'}</strong>
      </div>
      <div className="inline-metadata">
        <span>{gene} expression</span>
        <strong>{expression ? `${fmt(expression.value, 3)} · z ${fmt(expression.score)}` : 'No data'}</strong>
      </div>
      {expression?.low_stability && (
        <p className="empty-note">Low AHBA differential stability (r ≤ 0.2); regional pattern may not replicate across donors.</p>
      )}
      {atrophy.length > 0 ? (
        <table className="compare-table">
          <thead>
            <tr><th>Atrophy</th><th>d</th><th title="z of −d; higher = more atrophy">score</th></tr>
          </thead>
          <tbody>
            {atrophy.map((row) => (
              <tr key={row.disease}>
                <td>{row.label.replace(/\s*\(.*\)$/, '')}</td>
                <td>{fmt(row.d)}</td>
                <td>{fmt(row.score)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="empty-note">No ENIGMA atrophy data for this region.</p>
      )}
    </div>
  );
}

export default function RightSidebar({
  groups,
  activeCategories,
  onToggleCategory,
  activeRows,
  totalRows,
  selectedGeneCategories,
  geneDetails,
  curatedEvidence = null,
  network,
  networkLoading,
  networkError,
  selectedGene,
  onGeneSelect,
  includeCombined,
  summary,
  geneRows = [],
  knownGenes = [],
  layer = 'enrichment',
  layerData,
  layerRegions = [],
  layerSources = [],
  correlationQuery = '',
}) {
  const layerMode = layer !== 'enrichment';
  const topRegions = activeRows.slice(0, 6);
  const [correlations, setCorrelations] = useState(null);
  const selectedNode = network?.nodes?.find((node) => node.data.id === selectedGene)?.data || null;
  const [focusRegion, setFocusRegion] = useState(null);
  const [regionDetail, setRegionDetail] = useState(null);
  const [compareInput, setCompareInput] = useState('');
  const [compareGene, setCompareGene] = useState('');
  const [compareRows, setCompareRows] = useState([]);

  useEffect(() => {
    setRegionDetail(null);
    if (!focusRegion) return undefined;
    const controller = new AbortController();
    const params = new URLSearchParams({ name: focusRegion.atlas_region });
    if (focusRegion.hemisphere) params.set('hemisphere', focusRegion.hemisphere);
    if (selectedGene) params.set('gene', selectedGene);
    readJson(`${API_BASE}/region?${params}`, controller.signal)
      .then(setRegionDetail)
      .catch((err) => {
        if (err.name !== 'AbortError') setRegionDetail({ error: true });
      });
    return () => controller.abort();
  }, [focusRegion, selectedGene]);

  useEffect(() => {
    setCompareRows([]);
    if (!compareGene) return undefined;
    const controller = new AbortController();
    readJson(`${API_BASE}/gene?name=${encodeURIComponent(compareGene)}`, controller.signal)
      .then(setCompareRows)
      .catch(() => {});
    return () => controller.abort();
  }, [compareGene]);

  useEffect(() => {
    setCorrelations(null);
    if (!correlationQuery) return undefined;
    const controller = new AbortController();
    readJson(`${API_BASE}/correlations?${correlationQuery}`, controller.signal)
      .then(setCorrelations)
      .catch((err) => {
        if (err.name !== 'AbortError') setCorrelations({ error: true });
      });
    return () => controller.abort();
  }, [correlationQuery]);

  const compareTable = useMemo(() => {
    if (!compareGene) return [];
    const primary = maxZByRegion(geneRows);
    const secondary = maxZByRegion(compareRows);
    return Array.from(new Set([...primary.keys(), ...secondary.keys()]))
      .map((key) => {
        const [region, hemisphere] = key.split('|');
        return { key, region, hemisphere, a: primary.get(key), b: secondary.get(key) };
      })
      .sort((left, right) => Math.max(right.a ?? -Infinity, right.b ?? -Infinity) - Math.max(left.a ?? -Infinity, left.b ?? -Infinity))
      .slice(0, 12);
  }, [compareGene, compareRows, geneRows]);

  function submitCompare(event) {
    event.preventDefault();
    setCompareGene(compareInput.trim().toUpperCase());
  }

  return (
    <aside className="sidebar sidebar--right">
      <section className="panel">
        <div className="panel__heading panel__heading--compact">
          <div>
            <h2>Gene Groups</h2>
            <p>Filter FAIR gene classes in or out of the expression overlay.</p>
          </div>
        </div>

        <div className="group-toggle-list">
          {GENE_GROUP_ORDER.map((category) => {
            const Icon = GROUP_ICONS[category];
            const meta = GROUP_META[category];
            const group = groups[category];
            const active = activeCategories[category];

            return (
              <button
                key={category}
                type="button"
                className={`group-toggle ${active ? 'is-active' : ''}`}
                style={{ '--group-color': meta.color, '--group-tint': meta.tint }}
                onClick={() => onToggleCategory(category)}
              >
                <span className="group-toggle__icon"><Icon size={18} strokeWidth={2} /></span>
                <span className="group-toggle__copy">
                  <strong>{meta.shortLabel}</strong>
                  <small>{group?.available_gene_count || 0} mapped genes</small>
                </span>
              </button>
            );
          })}
        </div>
      </section>

      <section className="panel panel--network">
        <div className="panel__heading panel__heading--compact">
          <div>
            <h2>Interaction Network</h2>
            <p>Spatial expression and local ferroptosis interactions stay in sync across the workspace.</p>
          </div>
        </div>

        <GeneNetworkPanel
          network={network}
          loading={networkLoading}
          error={networkError}
          selectedGene={selectedGene}
          activeCategories={activeCategories}
          includeCombined={includeCombined}
          onGeneSelect={onGeneSelect}
        />
      </section>

      <section className="panel">
        <div className="metrics-grid">
          <div className="metric-tile">
            <span>Visible regions</span>
            <strong>{activeRows.length}</strong>
          </div>
          <div className="metric-tile">
            <span>Total hits</span>
            <strong>{totalRows}</strong>
          </div>
          <div className="metric-tile">
            <span>Atlas genes</span>
            <strong>{summary?.genes || 0}</strong>
          </div>
          <div className="metric-tile">
            <span>Brain regions</span>
            <strong>{summary?.regions || 0}</strong>
          </div>
        </div>
      </section>

      <section className="panel">
        <div className="panel__heading panel__heading--compact">
          <div>
            <h2>Gene Context</h2>
            <p>FAIR group membership and regional footprint for the selected gene.</p>
          </div>
        </div>

        <div className="chip-row">
          {selectedGeneCategories.length ? (
            selectedGeneCategories.map((category) => (
              <span
                key={category}
                className="category-chip"
                style={{ '--chip-color': GROUP_META[category]?.color || GROUP_META.combined.color }}
              >
                {GROUP_META[category]?.shortLabel || category}
              </span>
            ))
          ) : (
            <span className="category-chip category-chip--muted">Atlas-only</span>
          )}
        </div>

        <div className="inline-metadata">
          <span>Distinct regions</span>
          <strong>{geneDetails?.region_count || 0}</strong>
        </div>

        <div className="inline-metadata">
          <span>Network degree</span>
          <strong>{selectedNode?.degree || 0}</strong>
        </div>

        {geneDetails?.evidence && <p className="gene-evidence">{geneDetails.evidence}</p>}
        {geneDetails?.confidence?.length > 0 && (
          <div className="inline-metadata">
            <span>Confidence</span>
            <strong>{geneDetails.confidence.join(', ')}</strong>
          </div>
        )}
        {geneDetails?.pmids?.length > 0 && (
          <div className="link-list">
            {geneDetails.pmids.map((pmid) => (
              <a key={pmid} href={`https://pubmed.ncbi.nlm.nih.gov/${pmid}/`} target="_blank" rel="noreferrer">PMID {pmid}</a>
            ))}
          </div>
        )}
        {curatedEvidence?.top_papers?.length > 0 ? (
          <>
            <div className="inline-metadata">
              <span>Curated evidence</span>
              <strong>{String(curatedEvidence.evidence_strength || '').replace(/_/g, ' ')}</strong>
            </div>
            <div className="link-list">
              {curatedEvidence.top_papers.filter((paper) => paper.doi).map((paper) => (
                <a key={paper.doi} href={`https://doi.org/${paper.doi}`} target="_blank" rel="noreferrer">
                  {paper.doi}{paper.journal ? ` · ${paper.journal}` : ''}
                </a>
              ))}
            </div>
          </>
        ) : (
          <p className="empty-note">No curated literature links.</p>
        )}
      </section>

      <section className="panel">
        <div className="panel__heading panel__heading--compact">
          <div>
            <h2>Highlighted Regions</h2>
            <p>
              {layerMode
                ? `Regions sorted by ${layerData?.title || 'layer'} score (z). Select a region to list its genes.`
                : 'Hits sorted by Region Z. Select a region to list its genes.'}
            </p>
          </div>
        </div>

        <div className="region-list">
          {layerMode ? (
            layerRegions.length ? (
              layerRegions.slice(0, 12).map((row) => {
                const region = { atlas_region: row.label, hemisphere: row.hemisphere };
                const active = focusRegion && regionKey(focusRegion) === regionKey(region);
                return (
                  <button
                    type="button"
                    className={`region-row region-row--button ${active ? 'is-active' : ''}`}
                    key={regionKey(region)}
                    aria-pressed={Boolean(active)}
                    onClick={() => setFocusRegion(active ? null : region)}
                  >
                    <span className="region-row__swatch" style={{ background: GROUP_META.combined.color }} />
                    <span className="region-row__copy">
                      <strong>{formatRegionName(row.label)}{row.hemisphere ? ` (${row.hemisphere})` : ''}</strong>
                      <span>{Number(row.value).toFixed(3)}{layerData?.unit ? ` ${layerData.unit}` : ''}</span>
                    </span>
                    <b title="Layer score (z across regions)">{Number(row.score).toFixed(2)}</b>
                  </button>
                );
              })
            ) : (
              <p className="empty-note">{layerData ? 'No regions meet the current threshold.' : 'Loading layer regions...'}</p>
            )
          ) : topRegions.length ? (
            topRegions.map((row, index) => {
              const active = focusRegion && regionKey(focusRegion) === regionKey(row);
              return (
                <button
                  type="button"
                  className={`region-row region-row--button ${active ? 'is-active' : ''}`}
                  key={`${regionKey(row)}-${row.category}-${index}`}
                  aria-pressed={Boolean(active)}
                  onClick={() => setFocusRegion(active ? null : row)}
                >
                  <span
                    className="region-row__swatch"
                    style={{ background: GROUP_META[row.category]?.color || GROUP_META.combined.color }}
                  />
                  <span className="region-row__copy">
                    <strong>{formatRegionName(row.atlas_region)}{row.hemisphere ? ` (${row.hemisphere})` : ''}</strong>
                    <span>{GROUP_META[row.category]?.shortLabel || 'Composite'}</span>
                  </span>
                  <b title="Region enrichment Z">{Number(row.z_score).toFixed(2)}</b>
                </button>
              );
            })
          ) : (
            <p className="empty-note">No regions meet the current category and threshold filters.</p>
          )}
        </div>

        {focusRegion && (
          <div className="region-detail">
            <h3>
              {formatRegionName(focusRegion.atlas_region)}
              {focusRegion.hemisphere ? ` (${focusRegion.hemisphere})` : ''}
            </h3>
            {!regionDetail ? (
              <p className="empty-note">Loading region genes...</p>
            ) : regionDetail.error ? (
              <p className="empty-note">Region details unavailable.</p>
            ) : (
              <>
                <RegionProfile profile={regionDetail.profile} gene={selectedGene} />
                <ol className="region-detail__genes">
                  {regionDetail.genes.slice(0, 15).map((entry) => (
                    <li key={`${entry.gene}-${entry.category}`}>
                      <button type="button" onClick={() => onGeneSelect(entry.gene)}>{entry.gene}</button>
                      <span>{GROUP_META[entry.category]?.shortLabel || entry.category}</span>
                      <b title="Region enrichment Z">{Number(entry.z_score).toFixed(2)}</b>
                    </li>
                  ))}
                </ol>
              </>
            )}
          </div>
        )}
      </section>

      <section className="panel">
        <div className="panel__heading panel__heading--compact">
          <div>
            <h2>Spatial correlations</h2>
            <p>
              {correlations?.x?.label || (layer === 'geneset' ? 'Gene-set score' : `${selectedGene} expression`)} against iron and disease atrophy.
            </p>
          </div>
        </div>

        {!correlations ? (
          <p className="empty-note">Loading correlations...</p>
        ) : correlations.error ? (
          <p className="empty-note">Correlations unavailable for this selection.</p>
        ) : (
          <table className="compare-table">
            <thead>
              <tr><th>Target</th><th>r</th><th>n</th><th>p (naive)</th></tr>
            </thead>
            <tbody>
              {correlations.results.map((row) => (
                <tr key={row.target}>
                  <td>{row.label}</td>
                  <td>{Number(row.r).toFixed(2)}</td>
                  <td>{row.n}</td>
                  <td>{Number(row.p_naive) < 0.001 ? Number(row.p_naive).toExponential(1) : Number(row.p_naive).toFixed(3)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="empty-note">Spearman across DK regions; p-values ignore spatial autocorrelation (no spin test).</p>
      </section>

      <section className="panel">
        <div className="panel__heading panel__heading--compact">
          <div>
            <h2>Compare</h2>
            <p>Region Z of {selectedGene} against a second gene.</p>
          </div>
        </div>

        <form className="search-form" onSubmit={submitCompare}>
          <input
            list="compare-genes"
            value={compareInput}
            onChange={(event) => setCompareInput(event.target.value)}
            placeholder="Compare with..."
            aria-label="Compare with gene"
          />
          <datalist id="compare-genes">
            {knownGenes.map((gene) => <option key={gene} value={gene} />)}
          </datalist>
          <button type="submit">Compare</button>
        </form>

        {compareGene && (
          compareTable.length ? (
            <table className="compare-table">
              <thead>
                <tr><th>Region</th><th>{selectedGene}</th><th>{compareGene}</th></tr>
              </thead>
              <tbody>
                {compareTable.map((row) => (
                  <tr key={row.key}>
                    <td>{formatRegionName(row.region)}{row.hemisphere ? ` (${row.hemisphere})` : ''}</td>
                    <td>{row.a === undefined ? '-' : row.a.toFixed(2)}</td>
                    <td>{row.b === undefined ? '-' : row.b.toFixed(2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="empty-note">No atlas rows for {compareGene}.</p>
          )
        )}
      </section>

      <section className="panel">
        <details className="about-values">
          <summary>About these values</summary>
          <p>
            Region Z is the ABAGEN region-level enrichment: the mean z-score of each FAIR class&apos;s top genes
            within a Desikan-Killiany parcel. Every gene listed for that region and class inherits the same value;
            it is not per-gene expression.
          </p>
          <p>Regions are Desikan-Killiany parcels per hemisphere (L/R). Maps paint whole parcels, smoothed for display.</p>
          {summary?.atlas && <p>Atlas: {summary.atlas.name} ({summary.atlas.source})</p>}
          {summary?.sources?.length > 0 && (
            <ul>
              {summary.sources.map((source) => (
                <li key={source.file}>{source.file} <code>{source.sha256}</code> ({source.rows} rows)</li>
              ))}
            </ul>
          )}
          {layerSources.length > 0 && (
            <>
              <p>Research layers are z-scored across Desikan-Killiany regions (atrophy uses −d, so higher = more atrophy).</p>
              <ul>
                {layerSources.map((source) => (
                  <li key={source.id}>
                    {source.url ? <a href={source.url} target="_blank" rel="noreferrer">{source.title}</a> : source.title}
                    {source.citation ? ` — ${source.citation}` : ''}
                    {source.license ? ` (${source.license})` : ''}
                  </li>
                ))}
              </ul>
            </>
          )}
        </details>
      </section>
    </aside>
  );
}
