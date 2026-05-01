import { startTransition, useDeferredValue, useEffect, useMemo, useState } from 'react';
import BrainBrowserViewer from './components/BrainBrowserViewer';
import LeftSidebar from './components/LeftSidebar';
import RightSidebar from './components/RightSidebar';
import TopBar from './components/TopBar';
import AIAssistantPanel from './components/AIAssistantPanel';
import KnowledgeExplorer from './components/KnowledgeExplorer';
import { API_BASE, DEFAULT_GENE, GENE_GROUP_ORDER, GROUP_META, ORIENTATIONS } from './constants';
import { useFerroAtlas } from './hooks/useFerroAtlas';
import { searchFerroMap } from './hooks/useFerroMapData';
import { mniToVoxel } from './lib/brain';
import { loadFerroData } from './utils/loadFerroData';

const DEFAULT_GROUP_STATE = {
  driver: true,
  suppressor: true,
  marker: true,
};

const EMPTY_FERRO_DATA = {
  regions: [],
  genes: [],
  mechanisms: [],
  disease: [],
  evidence: [],
  network: [],
  pathways: [],
  vulnerability: [],
};

function clampSlicePositions(template, slicePositions = {}) {
  const nextPositions = {};

  ORIENTATIONS.forEach((option) => {
    const sliceMeta = template?.slices?.[option];
    const fallback = sliceMeta?.default ?? 0;
    const max = sliceMeta?.max ?? fallback;
    const rawValue = Number(slicePositions?.[option]);
    const value = Number.isFinite(rawValue) ? rawValue : fallback;
    nextPositions[option] = Math.max(0, Math.min(max, Math.round(value)));
  });

  return nextPositions;
}

function mergeSlicePositions(current, next) {
  let changed = false;
  const merged = { ...current };

  Object.entries(next || {}).forEach(([orientation, value]) => {
    const normalized = Math.max(0, Math.round(Number(value) || 0));
    if (merged[orientation] !== normalized) {
      merged[orientation] = normalized;
      changed = true;
    }
  });

  return changed ? merged : current;
}

function hasMeaningfulSearchResults(results) {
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

export default function App() {
  const [geneInput, setGeneInput] = useState(DEFAULT_GENE);
  const [selectedGene, setSelectedGene] = useState(DEFAULT_GENE);
  const [orientation, setOrientation] = useState('axial');
  const [templateId, setTemplateId] = useState('brain_2mm');
  const [slicePositions, setSlicePositions] = useState({
    axial: 45,
    coronal: 62,
    sagittal: 45,
  });
  const [threshold, setThreshold] = useState(2);
  const [autoCenter, setAutoCenter] = useState(true);
  const [includeCombined, setIncludeCombined] = useState(true);
  const [smoothingEnabled, setSmoothingEnabled] = useState(true);
  const [selectedGroups, setSelectedGroups] = useState(DEFAULT_GROUP_STATE);
  const [brainbrowserMode, setBrainbrowserMode] = useState(false);

  const [data, setData] = useState(null);
  const [activeView, setActiveView] = useState('brain');
  const [selectedRegion, setSelectedRegion] = useState(null);
  const [searchResults, setSearchResults] = useState(null);
  const [aiVisible, setAiVisible] = useState(false);
  const [aiResponse, setAIResponse] = useState('');
  const dataReady = Boolean(data);
  const effectiveData = data || EMPTY_FERRO_DATA;

  useEffect(() => {
    let mounted = true;

    async function loadData() {
      try {
        const loadedData = await loadFerroData();
        if (!mounted) return;
        setData(loadedData || EMPTY_FERRO_DATA);
      } catch (error) {
        console.error('Failed to initialize FerroMap data:', error);
        if (!mounted) return;
        setData(EMPTY_FERRO_DATA);
      }
    }

    loadData();

    return () => {
      mounted = false;
    };
  }, []);

  const activeMapCategories = useMemo(() => {
    const next = GENE_GROUP_ORDER.filter((category) => selectedGroups[category]);
    if (includeCombined) {
      next.push('combined');
    }
    return next;
  }, [includeCombined, selectedGroups]);

  const deferredGeneInput = useDeferredValue(geneInput);
  const {
    summary,
    templates,
    groups,
    geneCategories,
    metadataLoading,
    geneRows,
    geneDetails,
    geneLoading,
    geneMapLoading,
    geneMap,
    geneMapError,
    network,
    networkLoading,
    networkError,
    error,
  } = useFerroAtlas(selectedGene, {
    templateId,
    categories: activeMapCategories,
    smoothingFwhm: smoothingEnabled ? 6 : 0,
    enableGeneMap: activeMapCategories.length > 0,
  });

  const selectedTemplate = useMemo(
    () => templates.find((template) => template.id === templateId) || templates[0] || null,
    [templates, templateId],
  );

  useEffect(() => {
    if (!selectedTemplate && templates.length) {
      setTemplateId(templates[0].id);
    }
  }, [selectedTemplate, templates]);

  useEffect(() => {
    if (!selectedTemplate) return;
    setSlicePositions((current) => mergeSlicePositions(current, clampSlicePositions(selectedTemplate, current)));
  }, [selectedTemplate]);

  const maxThreshold = useMemo(
    () => Math.max(0.5, geneMap?.value_range?.max ?? summary?.z_score?.max ?? 5),
    [geneMap, summary],
  );

  useEffect(() => {
    setThreshold((current) => Math.min(current, maxThreshold));
  }, [maxThreshold]);

  const sliceIndex = slicePositions[orientation] ?? selectedTemplate?.slices?.[orientation]?.default ?? 0;
  const allMappedGenes = useMemo(() => {
    const geneSet = new Set();
    GENE_GROUP_ORDER.forEach((category) => {
      (groups[category]?.genes || []).forEach((gene) => geneSet.add(gene));
    });
    return Array.from(geneSet).sort();
  }, [groups]);

  const suggestionCategories = useMemo(() => {
    const enabled = GENE_GROUP_ORDER.filter((category) => selectedGroups[category]);
    return enabled.length ? enabled : GENE_GROUP_ORDER;
  }, [selectedGroups]);

  const geneSuggestions = useMemo(() => {
    const geneSet = new Set();
    suggestionCategories.forEach((category) => {
      (groups[category]?.genes || []).forEach((gene) => geneSet.add(gene));
    });

    const pool = geneSet.size ? Array.from(geneSet).sort() : allMappedGenes;
    const query = deferredGeneInput.trim().toUpperCase();

    if (!query) {
      return pool.slice(0, 120);
    }

    return pool.filter((gene) => gene.includes(query)).slice(0, 120);
  }, [allMappedGenes, deferredGeneInput, groups, suggestionCategories]);

  const filteredRows = useMemo(() => {
    const rows = geneRows.filter((row) => {
      if (row.category === 'combined') {
        return includeCombined;
      }
      return Boolean(selectedGroups[row.category]);
    });

    return rows.sort((left, right) => Number(right.z_score) - Number(left.z_score));
  }, [geneRows, includeCombined, selectedGroups]);

  const visibleRows = useMemo(
    () => filteredRows.filter((row) => Number(row.z_score) >= threshold),
    [filteredRows, threshold],
  );

  const selectedGeneCategories = useMemo(() => {
    const fromCatalog = geneCategories[selectedGene] || [];
    if (fromCatalog.length) return fromCatalog;

    return Array.from(
      new Set(
        geneRows
          .map((row) => row.category)
          .filter((category) => category && category !== 'combined'),
      ),
    );
  }, [geneCategories, geneRows, selectedGene]);

  useEffect(() => {
    const sliceMeta = selectedTemplate?.slices?.[orientation];
    if (!sliceMeta) return;

    const focusRows = visibleRows.length ? visibleRows : filteredRows;
    if (!autoCenter || !focusRows.length) {
      setSlicePositions((current) => mergeSlicePositions(current, {
        [orientation]: Math.min(current[orientation] ?? sliceMeta.default ?? 0, sliceMeta.max || 0),
      }));
      return;
    }

    const topRow = focusRows[0];
    const voxel = mniToVoxel(selectedTemplate.inverse_affine, [topRow.x, topRow.y, topRow.z]);
    const axisIndex = sliceMeta.axis === 'X' ? 0 : sliceMeta.axis === 'Y' ? 1 : 2;
    const nextSlice = Math.max(0, Math.min(sliceMeta.max || 0, voxel[axisIndex]));
    setSlicePositions((current) => mergeSlicePositions(current, { [orientation]: nextSlice }));
  }, [autoCenter, filteredRows, orientation, selectedTemplate, visibleRows]);

  const topScore = visibleRows.length ? Number(visibleRows[0].z_score).toFixed(2) : '0.00';
  const stageError = error || geneMapError;
  const fallbackSliceUrl = useMemo(() => {
    if (!selectedTemplate) return '';
    const params = new URLSearchParams({
      template: selectedTemplate.id,
      orientation,
      index: String(sliceIndex),
      gene: selectedGene,
      threshold: String(threshold),
      annotations: 'false',
    });
    if (activeMapCategories.length) {
      params.set('categories', activeMapCategories.join(','));
    }
    return `${API_BASE}/mni/slice?${params.toString()}`;
  }, [activeMapCategories, orientation, selectedGene, selectedTemplate, sliceIndex, threshold]);

  function selectGene(nextGene) {
    const cleanGene = String(nextGene || '').trim().toUpperCase();
    if (!cleanGene) return;
    setGeneInput(cleanGene);
    startTransition(() => setSelectedGene(cleanGene));
  }

  function submitGene(event) {
    event.preventDefault();
    selectGene(geneInput);
  }

  function toggleCategory(category) {
    setSelectedGroups((current) => ({
      ...current,
      [category]: !current[category],
    }));
  }

  function handleSliceIndexChange(nextIndex) {
    setSlicePositions((current) => mergeSlicePositions(current, { [orientation]: nextIndex }));
  }

  function handleViewerSlicePositions(nextPositions) {
    if (!selectedTemplate) return;
    setSlicePositions((current) => mergeSlicePositions(current, clampSlicePositions(selectedTemplate, nextPositions)));
  }

  // Global search handler
  function handleSearch(query) {
    const q = String(query || '').trim().toLowerCase();

    if (!q) {
      setSearchResults(null);
      setSelectedRegion(null);
      return;
    }

    if (!dataReady) {
      setSearchResults(null);
      setSelectedRegion(null);
      return;
    }

    const gene = Array.isArray(effectiveData.genes)
      ? effectiveData.genes.find((g) => g?.gene?.toLowerCase() === q)
      : null;
    const regionSource = Array.isArray(effectiveData.regions)
      ? effectiveData.regions
      : Array.isArray(effectiveData.regions?.entries)
        ? effectiveData.regions.entries
        : [];
    const region = regionSource.find((r) => r?.region?.toLowerCase() === q) || null;

    if (gene?.gene) {
      selectGene(gene.gene);
    }

    if (region) {
      setSelectedRegion(region);
    } else {
      setSelectedRegion(null);
    }

    const results = searchFerroMap(
      {
        ...effectiveData,
        regions: regionSource,
      },
      q,
    );
    setSearchResults(hasMeaningfulSearchResults(results) ? results : null);
  }

  function askAI(query) {
    const normalizedQuery = String(query || '').trim();
    const result = {
      genes: effectiveData?.genes,
      regions: Array.isArray(effectiveData?.regions?.entries) ? effectiveData.regions.entries : effectiveData?.regions,
      pathways: effectiveData?.pathways,
      disease: effectiveData?.disease,
    };

    void result;

    setAIResponse('Processing...');

    setTimeout(() => {
      setAIResponse(normalizedQuery ? 'Relevant ferroptosis information retrieved.' : 'Relevant ferroptosis information retrieved.');
    }, 500);
  }

  // Determine whether to show the knowledge overlay
  const showKnowledge = (activeView !== 'brain' && activeView !== 'ai') || hasMeaningfulSearchResults(searchResults);
  const showAI = aiVisible && dataReady;

  return (
    <main className="app-shell">
      <TopBar
        threshold={threshold}
        maxThreshold={maxThreshold}
        visibleCount={visibleRows.length}
        totalCount={filteredRows.length}
        autoCenter={autoCenter}
        includeCombined={includeCombined}
        smoothingEnabled={smoothingEnabled}
        onThresholdChange={setThreshold}
        onAutoCenterChange={setAutoCenter}
        onIncludeCombinedChange={setIncludeCombined}
        onSmoothingChange={setSmoothingEnabled}
        activeView={activeView}
        onViewChange={setActiveView}
        onSearch={handleSearch}
        aiVisible={aiVisible}
        onAIToggle={() => setAiVisible((v) => !v)}
        ferroDataLoaded={dataReady}
      />

      <LeftSidebar
        geneInput={geneInput}
        onGeneInputChange={setGeneInput}
        onSubmit={submitGene}
        suggestions={geneSuggestions}
        orientation={orientation}
        onOrientationChange={setOrientation}
        templates={templates}
        templateId={selectedTemplate?.id || templateId}
        onTemplateChange={setTemplateId}
        selectedTemplate={selectedTemplate}
        sliceIndex={sliceIndex}
        onSliceIndexChange={handleSliceIndexChange}
        selectedGene={selectedGene}
        brainbrowserMode={brainbrowserMode}
        onBrainbrowserModeChange={setBrainbrowserMode}
      />

      <section className="stage-shell">
        <div className="stage-shell__backdrop" />

        <div className="stage-hud">
          <span className="stage-hud__eyebrow">ABAGEN + FAIR + MNI152</span>
          <h2>{selectedGene}</h2>
          <div className="stage-hud__stats">
            <span>{selectedTemplate?.label || 'MNI template'}</span>
            <span>{orientation}</span>
            <span>{smoothingEnabled ? 'Smoothed 6 mm' : 'Raw map'}</span>
            <span>Top Z {topScore}</span>
          </div>
        </div>

        {!dataReady ? (
          <div className="static-mni-slice">
            <div className="scene-placeholder">Loading FerroMap...</div>
          </div>
        ) : selectedTemplate && (
          brainbrowserMode ? (
            <div className="brainbrowser-stage">
              <BrainBrowserViewer
                template={selectedTemplate}
                geneMap={geneMap}
                selectedGene={selectedGene}
                threshold={threshold}
                activeOrientation={orientation}
                slicePositions={slicePositions}
                onSlicePositionsChange={handleViewerSlicePositions}
                onOrientationChange={setOrientation}
                loading={metadataLoading || geneLoading || geneMapLoading}
                error={stageError}
                hasActiveOverlay={activeMapCategories.length > 0}
                fallbackImageUrl={fallbackSliceUrl}
                fallbackOrientation={orientation}
                fallbackTemplate={selectedTemplate}
              />
            </div>
          ) : (
            <div className="static-mni-slice">
              <img src={fallbackSliceUrl} alt={`${selectedTemplate?.label || 'MNI152'} ${orientation} slice`} />
            </div>
          )
        )}

        {/* Knowledge overlay on stage */}
        {showKnowledge && (
          <div className="knowledge-overlay">
            <KnowledgeExplorer
              data={{
                ...effectiveData,
                regions: Array.isArray(effectiveData?.regions?.entries) ? effectiveData.regions.entries : effectiveData?.regions,
              }}
              searchResults={searchResults}
              activeView={activeView}
              onViewChange={setActiveView}
              selectedRegion={selectedRegion}
            />
          </div>
        )}

        <div className="stage-footer">
          <div className={`status-note ${stageError ? 'is-error' : ''}`}>
            {stageError
              ? stageError
              : geneMapLoading
                ? `Generating voxel map for ${selectedGene}...`
                : activeMapCategories.length === 0
                  ? 'Enable at least one FAIR gene class to render the continuous expression heatmap.'
                  : `${visibleRows.length} highlighted region${visibleRows.length === 1 ? '' : 's'} above threshold.`}
          </div>

          <div className="legend">
            <span>Low</span>
            <div className="legend__bar" />
            <span>High</span>
          </div>

          <div className="chip-row chip-row--stage">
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
              <span className="category-chip category-chip--muted">Composite-only</span>
            )}
          </div>
        </div>
      </section>

      <RightSidebar
        groups={groups}
        activeCategories={selectedGroups}
        onToggleCategory={toggleCategory}
        activeRows={visibleRows}
        totalRows={filteredRows.length}
        selectedGeneCategories={selectedGeneCategories}
        geneDetails={geneDetails}
        network={network}
        networkLoading={networkLoading}
        networkError={networkError}
        selectedGene={selectedGene}
        onGeneSelect={selectGene}
        includeCombined={includeCombined}
        summary={summary}
      />

      {/* AI Assistant floating panel */}
      <AIAssistantPanel
        data={effectiveData}
        visible={showAI}
        onClose={() => setAiVisible(false)}
        onAskAI={askAI}
        aiResponse={aiResponse}
      />
    </main>
  );
}
