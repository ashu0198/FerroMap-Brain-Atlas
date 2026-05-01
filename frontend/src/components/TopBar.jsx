import { Brain, Dna, Focus, Layers3, Route, SlidersHorizontal, Sparkles, AlertTriangle, Bot, Search } from 'lucide-react';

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

const NAV_ITEMS = [
  { key: 'brain', label: 'Brain', icon: Brain },
  { key: 'network', label: 'Network', icon: Dna },
  { key: 'pathways', label: 'Pathways', icon: Route },
  { key: 'ai', label: 'AI', icon: Bot },
];

export default function TopBar({
  threshold,
  maxThreshold,
  visibleCount,
  totalCount,
  autoCenter,
  includeCombined,
  smoothingEnabled,
  onThresholdChange,
  onAutoCenterChange,
  onIncludeCombinedChange,
  onSmoothingChange,
  // New props
  activeView,
  onViewChange,
  onSearch,
  aiVisible,
  onAIToggle,
  ferroDataLoaded,
}) {
  return (
    <header className="top-bar">
      <div className="top-bar__title">
        <div className="top-bar__icon">
          <SlidersHorizontal size={18} strokeWidth={2} />
        </div>
        <div>
          <strong>FerroMap Brain Atlas</strong>
          <span>{visibleCount} of {totalCount} regional hits visible</span>
        </div>
      </div>

      {/* Global search bar */}
      <div className="top-bar__search">
        <div className="global-search-form">
          <Search size={16} className="global-search-form__icon" />
          <input
            id="global-search"
            type="text"
            placeholder="Search gene or brain region..."
            onChange={(e) => onSearch?.(e.target.value)}
          />
        </div>
      </div>

      {/* Navigation tabs */}
      <nav className="top-bar__nav">
        {NAV_ITEMS.map(({ key, label, icon: Icon }) => (
          <button
            key={key}
            type="button"
            className={`nav-tab ${activeView === key ? 'nav-tab--active' : ''}`}
            onClick={() => {
              if (key === 'ai') {
                onAIToggle?.();
                onViewChange?.('ai');
                return;
              }
              onViewChange?.(key);
            }}
          >
            <Icon size={14} />
            <span>{label}</span>
          </button>
        ))}
      </nav>

      {/* Threshold control */}
      <div className="threshold-control">
        <div className="threshold-control__label">
          <span>Threshold</span>
          <strong>Z {threshold.toFixed(2)}</strong>
        </div>
        <input
          type="range"
          min="0"
          max={Math.max(maxThreshold, 0.5)}
          step="0.05"
          value={threshold}
          onChange={(event) => onThresholdChange(Number(event.target.value))}
        />
      </div>

      <div className="top-bar__toggles">
        <ToggleChip icon={Focus} checked={autoCenter} label="Auto-focus slice" onChange={onAutoCenterChange} />
        <ToggleChip
          icon={Layers3}
          checked={includeCombined}
          label="Atlas composite"
          onChange={onIncludeCombinedChange}
        />
        <ToggleChip
          icon={Sparkles}
          checked={smoothingEnabled}
          label="Smooth map"
          onChange={onSmoothingChange}
        />
        {aiVisible && ferroDataLoaded ? <span className="nav-tab__dot" /> : null}
      </div>
    </header>
  );
}
