import { Brain, Crosshair, Search } from 'lucide-react';
import { ORIENTATIONS, ORIENTATION_META } from '../constants';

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
}) {
  const sliceMeta = selectedTemplate?.slices?.[orientation];

  return (
    <aside className="sidebar sidebar--left">
      <section className="panel">
        <div className="panel__heading">
          <span className="panel__icon"><Brain size={18} strokeWidth={2} /></span>
          <div>
            <h1>FerroMap Brain Atlas</h1>
            <p>MNI152 slice explorer for ferroptosis-linked regional expression.</p>
          </div>
        </div>
      </section>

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
        <label className="field">
          <span>BrainBrowser Mode</span>
          <input
            type="checkbox"
            checked={brainbrowserMode}
            onChange={() => onBrainbrowserModeChange(!brainbrowserMode)}
          />
        </label>

        <div className="slice-readout">
          <span>Index {sliceIndex}</span>
          <span>{sliceMeta?.plane || ORIENTATION_META[orientation].plane}</span>
          <span>{sliceMeta?.axis ? `${sliceMeta.axis} axis` : 'MNI space'}</span>
        </div>
      </section>
    </aside>
  );
}
