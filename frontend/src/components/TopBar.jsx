import { Brain, Dna, Route, Bot, Search } from 'lucide-react';

const NAV_ITEMS = [
  { key: 'brain', label: 'Brain', icon: Brain },
  { key: 'network', label: 'Network', icon: Dna },
  { key: 'pathways', label: 'Pathways', icon: Route },
  { key: 'ai', label: 'AI', icon: Bot },
];

export default function TopBar({
  visibleCount,
  totalCount,
  activeView,
  onViewChange,
  onSearch,
  aiVisible,
  onAIToggle,
}) {
  return (
    <header className="top-bar">
      <div className="top-bar__title">
        <img className="top-bar__logo" src="/logo.svg" alt="" width="36" height="36" />
        <div>
          <h1>FerroMap Brain Atlas</h1>
          <span>{visibleCount} of {totalCount} regional hits visible</span>
        </div>
      </div>

      {/* Global search bar */}
      <div className="top-bar__search">
        <form
          className="global-search-form"
          role="search"
          onSubmit={(e) => {
            e.preventDefault();
            onSearch?.(e.currentTarget.elements.namedItem('q').value);
          }}
        >
          <Search size={16} className="global-search-form__icon" />
          <input
            id="global-search"
            name="q"
            type="search"
            placeholder="Search gene or brain region..."
            aria-label="Search gene or brain region"
            onChange={(e) => {
              if (!e.target.value) onSearch?.('');
            }}
          />
        </form>
      </div>

      {/* Navigation tabs */}
      <nav className="top-bar__nav">
        {NAV_ITEMS.map(({ key, label, icon: Icon }) => {
          const isAI = key === 'ai';
          const active = isAI ? aiVisible : activeView === key;
          return (
            <button
              key={key}
              type="button"
              aria-pressed={active}
              className={`nav-tab ${isAI ? 'nav-tab--ai' : ''} ${active ? 'nav-tab--active' : ''}`}
              onClick={() => (isAI ? onAIToggle?.() : onViewChange?.(key))}
            >
              <Icon size={14} />
              <span>{label}</span>
            </button>
          );
        })}
      </nav>
    </header>
  );
}
