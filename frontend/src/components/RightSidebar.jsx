import { Activity, Flame, Shield } from 'lucide-react';
import { GENE_GROUP_ORDER, GROUP_META } from '../constants';
import GeneNetworkPanel from './GeneNetworkPanel';
import { formatRegionName } from '../lib/brain';

const GROUP_ICONS = {
  driver: Flame,
  suppressor: Shield,
  marker: Activity,
};

export default function RightSidebar({
  groups,
  activeCategories,
  onToggleCategory,
  activeRows,
  totalRows,
  selectedGeneCategories,
  geneDetails,
  network,
  networkLoading,
  networkError,
  selectedGene,
  onGeneSelect,
  includeCombined,
  summary,
}) {
  const topRegions = activeRows.slice(0, 6);
  const selectedNode = network?.nodes?.find((node) => node.data.id === selectedGene)?.data || null;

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
      </section>

      <section className="panel">
        <div className="panel__heading panel__heading--compact">
          <div>
            <h2>Highlighted Regions</h2>
            <p>Current slice-aligned hits sorted by enrichment intensity.</p>
          </div>
        </div>

        <div className="region-list">
          {topRegions.length ? (
            topRegions.map((row, index) => (
              <div className="region-row" key={`${row.atlas_region}-${row.category}-${index}`}>
                <span
                  className="region-row__swatch"
                  style={{ background: GROUP_META[row.category]?.color || GROUP_META.combined.color }}
                />
                <div className="region-row__copy">
                  <strong>{formatRegionName(row.atlas_region)}</strong>
                  <span>{GROUP_META[row.category]?.shortLabel || 'Composite'}</span>
                </div>
                <b>{Number(row.z_score).toFixed(2)}</b>
              </div>
            ))
          ) : (
            <p className="empty-note">No regions meet the current category and threshold filters.</p>
          )}
        </div>
      </section>
    </aside>
  );
}
