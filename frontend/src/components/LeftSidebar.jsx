import { useEffect, useState } from 'react';
import { Brain, Crosshair, Focus, Globe, Layers3, Search, SlidersHorizontal, Sparkles } from 'lucide-react';
import { ORIENTATIONS, ORIENTATION_META } from '../constants';

function ToggleChip({ icon: Icon, checked, label, onChange }) {
  return (
    <label className={`toggle-chip ${checked ? 'is-active' : ''}`}>
      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} />
      <span className="toggle-chip__visual" />
      <Icon size={16} strokeWidth={1.9} />
      <span>{label}</span>
    </label>
  );
}

export default function LeftSidebar({
  geneInput,
  onGeneInputChange,
  onSubmit,
  suggestions,
  orientation,
  onOrientationChange,
  templates,
  templateId,
  onTemplateChange,
  selectedTemplate,
  sliceIndex,
  onSliceIndexChange,
  selectedGene,
  brainbrowserMode,
  onBrainbrowserModeChange,
  surfaceMode = false,
  onSurfaceModeChange,
  threshold,
  maxThreshold,
  onThresholdChange,
  autoCenter,
  onAutoCenterChange,
  includeCombined,
  onIncludeCombinedChange,
  smoothingEnabled,
  onSmoothingChange,
  layer = 'enrichment',
  layerOptions = [],
  onLayerChange,
  enrichmentOn = true,
  ironOn = false,
  onToggleEnrichment,
  onToggleIron,
  disease,
  diseases = [],
  onDiseaseChange,
  geneSet = '',
  onGeneSetApply,
  layerData,
}) {
  const sliceMeta = selectedTemplate?.slices?.[orientation];
  const [geneSetDraft, setGeneSetDraft] = useState(geneSet);
  const lowStability = layerData?.low_stability_genes || [];

  useEffect(() => setGeneSetDraft(geneSet), [geneSet]);

  function applyGeneSet(event) {
    event.preventDefault();
    onGeneSetApply(geneSetDraft);
  }

  return (
    <aside className="sidebar sidebar--left">
      <section className="panel">
        <div className="panel__heading panel__heading--compact">
          <span className="panel__icon"><Search size={16} strokeWidth={2} /></span>
          <div>
            <h2>Gene Search</h2>
            <p>Enter a gene symbol to map its regional signal.</p>
          </div>
        </div>

        <form className="search-form" onSubmit={onSubmit}>
          <input
            id="gene-search"
            value={geneInput}
            onChange={(event) => onGeneInputChange(event.target.value.toUpperCase())}
            list="gene-suggestions"
            placeholder="GPX4"
            spellCheck="false"
          />
          <button type="submit">Visualize</button>
          <datalist id="gene-suggestions">
            {suggestions.map((gene) => (
              <option key={gene} value={gene} />
            ))}
          </datalist>
        </form>

        <div className="inline-metadata">
          <span>Selected</span>
          <strong>{selectedGene}</strong>
        </div>
      </section>

      <section className="panel">
        <div className="panel__heading panel__heading--compact">
          <span className="panel__icon"><Crosshair size={16} strokeWidth={2} /></span>
          <div>
            <h2>View Controls</h2>
            <p>Switch anatomical orientation and move across the template.</p>
          </div>
        </div>

        <div className="segment-control" aria-label="Slice orientation">
          {ORIENTATIONS.map((option) => (
            <button
              key={option}
              type="button"
              className={orientation === option ? 'is-active' : ''}
              onClick={() => onOrientationChange(option)}
            >
              {ORIENTATION_META[option].label}
            </button>
          ))}
        </div>

        <label className="field">
          <span>Template</span>
          <select value={templateId} onChange={(event) => onTemplateChange(event.target.value)}>
            {templates.map((template) => (
              <option key={template.id} value={template.id}>
                {template.label}
              </option>
            ))}
          </select>
        </label>

        <label className="field">
          <span>{ORIENTATION_META[orientation].label} slice</span>
          <input
            type="range"
            min="0"
            max={sliceMeta?.max || 0}
            value={Math.min(sliceIndex, sliceMeta?.max || 0)}
            onChange={(event) => onSliceIndexChange(Number(event.target.value))}
          />
        </label>

        <div className="slice-readout">
          <span>Index {sliceIndex}</span>
          <span>{sliceMeta?.plane || ORIENTATION_META[orientation].plane}</span>
          <span>{sliceMeta?.axis ? `${sliceMeta.axis} axis` : 'MNI space'}</span>
        </div>
      </section>

      <section className="panel">
        <div className="panel__heading panel__heading--compact">
          <span className="panel__icon"><SlidersHorizontal size={16} strokeWidth={2} /></span>
          <div>
            <h2>Map Overlay</h2>
            <p>Threshold and render options for the expression map.</p>
          </div>
        </div>

        <div className="field">
          <span>Show on DK atlas</span>
          <div className="segment-control segment-control--two" role="group" aria-label="Maps shown on the DK atlas">
            <button
              type="button"
              className={enrichmentOn ? 'is-active' : ''}
              aria-pressed={enrichmentOn}
              disabled={enrichmentOn && !ironOn}
              onClick={onToggleEnrichment}
            >
              Gene enrichment
            </button>
            <button
              type="button"
              className={`segment-control__iron ${ironOn ? 'is-active' : ''}`}
              aria-pressed={ironOn}
              disabled={ironOn && !enrichmentOn && layer === 'iron'}
              onClick={onToggleIron}
            >
              Iron (QSM)
            </button>
          </div>
        </div>
        <label className="field">
          <span>Layer</span>
          <select value={layer} onChange={(event) => onLayerChange(event.target.value)}>
            {layerOptions.map((option) => (
              <option key={option.id} value={option.id}>{option.label}</option>
            ))}
          </select>
        </label>

        {layer === 'atrophy' && (
          <label className="field">
            <span>Disease</span>
            <select value={disease} onChange={(event) => onDiseaseChange(event.target.value)}>
              {diseases.map((option) => (
                <option key={option.id} value={option.id}>{option.label}</option>
              ))}
            </select>
          </label>
        )}

        {layer === 'geneset' && (
          <form className="field" onSubmit={applyGeneSet}>
            <span>Gene set (comma, space or newline separated)</span>
            <textarea
              rows={4}
              value={geneSetDraft}
              onChange={(event) => setGeneSetDraft(event.target.value)}
              aria-label="Gene set"
            />
            <div className="search-form"><span /><button type="submit">Apply</button></div>
          </form>
        )}

        {(layer === 'expression' || layer === 'geneset') && lowStability.length > 0 && (
          <p className="empty-note">
            Low AHBA differential stability (r ≤ 0.2): {lowStability.join(', ')}. Regional pattern may not replicate across donors.
          </p>
        )}

        <label className="field">
          <span className="field__label">
            Threshold <strong>{layer === 'enrichment' ? 'Region Z' : 'Score (z)'} ≥ {threshold.toFixed(2)}</strong>
          </span>
          <input
            type="range"
            min="0"
            max={maxThreshold}
            step="0.05"
            value={threshold}
            onChange={(event) => onThresholdChange(Number(event.target.value))}
          />
        </label>

        <div className="toggle-list">
          <ToggleChip icon={Focus} checked={autoCenter} label="Auto-focus slice" onChange={onAutoCenterChange} />
          <ToggleChip icon={Layers3} checked={includeCombined} label="Atlas composite" onChange={onIncludeCombinedChange} />
          <ToggleChip icon={Sparkles} checked={smoothingEnabled} label="Smooth map" onChange={onSmoothingChange} />
          <ToggleChip icon={Brain} checked={brainbrowserMode} label="Interactive 3D viewer" onChange={onBrainbrowserModeChange} />
          <ToggleChip icon={Globe} checked={surfaceMode} label="Cortical surface" onChange={onSurfaceModeChange} />
        </div>
      </section>
    </aside>
  );
}
