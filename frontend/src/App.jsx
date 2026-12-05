import { Suspense, lazy, startTransition, useDeferredValue, useEffect, useMemo, useState } from 'react';
import LeftSidebar from './components/LeftSidebar';
import RightSidebar from './components/RightSidebar';
import TopBar from './components/TopBar';
import AIAssistantPanel from './components/AIAssistantPanel';
import KnowledgeExplorer from './components/KnowledgeExplorer';
import { API_BASE, DEFAULT_GENE, GENE_GROUP_ORDER, GROUP_META, ORIENTATIONS } from './constants';
import { readJson, useFerroAtlas } from './hooks/useFerroAtlas';
import { mniToVoxel } from './lib/brain';
import { hasMeaningfulSearchResults, searchFerroMap } from './lib/knowledge';
import { loadFerroData } from './utils/loadFerroData';
import { LAYER_IDS, layerQuery, parseGeneSet, regionsAboveThreshold, surfaceQuery } from './lib/layers';
// Niivue is large; only fetch it when the interactive viewer or cortical surface is switched on.
const NiivueViewer = lazy(() => import('./components/NiivueViewer'));
const SurfaceViewer = lazy(() => import('./components/SurfaceViewer'));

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

// Shareable state: ?gene=&view=&orientation=&template=&z=&slice= (slice applies to the initial orientation).
const INITIAL_URL = new URLSearchParams(window.location.search);
const INITIAL_GENE = (INITIAL_URL.get('gene') || DEFAULT_GENE).trim().toUpperCase() || DEFAULT_GENE;
const INITIAL_ORIENTATION = ORIENTATIONS.includes(INITIAL_URL.get('orientation')) ? INITIAL_URL.get('orientation') : 'axial';
const INITIAL_THRESHOLD = Number.isFinite(Number.parseFloat(INITIAL_URL.get('z'))) ? Math.max(0, Number.parseFloat(INITIAL_URL.get('z'))) : 2;
const INITIAL_SLICE = Number.parseInt(INITIAL_URL.get('slice'), 10);
const INITIAL_LAYER = LAYER_IDS.includes(INITIAL_URL.get('layer')) ? INITIAL_URL.get('layer') : 'enrichment';
const INITIAL_DISEASE = INITIAL_URL.get('disease') || 'parkinsons';
const INITIAL_GENE_SET = INITIAL_URL.get('genes') || '';
const INITIAL_IRON_OVERLAY = INITIAL_URL.get('iron') === '1';
// 3D view: '' = static slice, 'volume' = Niivue multiplanar, 'surface' = cortical surface.
const INITIAL_VIEW_3D = ['volume', 'surface'].includes(INITIAL_URL.get('view3d')) ? INITIAL_URL.get('view3d') : '';

function csvCell(value) {
  const text = String(value ?? '');
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

export default function App() {
  const [geneInput, setGeneInput] = useState(INITIAL_GENE);
  const [selectedGene, setSelectedGene] = useState(INITIAL_GENE);
  const [orientation, setOrientation] = useState(INITIAL_ORIENTATION);
  const [templateId, setTemplateId] = useState(INITIAL_URL.get('template') || 'brain_2mm');
  const [slicePositions, setSlicePositions] = useState(() => ({
    axial: 45,
    coronal: 62,
    sagittal: 45,
    ...(Number.isFinite(INITIAL_SLICE) ? { [INITIAL_ORIENTATION]: INITIAL_SLICE } : {}),
  }));
  const [threshold, setThreshold] = useState(INITIAL_THRESHOLD);
  // A shared slice would be overridden by auto-focus, so start with it off.
  const [autoCenter, setAutoCenter] = useState(!Number.isFinite(INITIAL_SLICE));
  const [includeCombined, setIncludeCombined] = useState(true);
  const [smoothingEnabled, setSmoothingEnabled] = useState(true);
  const [selectedGroups, setSelectedGroups] = useState(DEFAULT_GROUP_STATE);
  const [view3d, setView3d] = useState(INITIAL_VIEW_3D);
  const [layer, setLayer] = useState(INITIAL_LAYER);
  const [disease, setDisease] = useState(INITIAL_DISEASE);
  const [geneSet, setGeneSet] = useState(INITIAL_GENE_SET);
  const [ironOverlay, setIronOverlay] = useState(INITIAL_IRON_OVERLAY);
  const [ironMap, setIronMap] = useState(null);
  const layerMode = layer !== 'enrichment';
  // "Gene enrichment" and "Iron (QSM)" can be shown alone or together on the same DK atlas view.
  const ironPrimary = layer === 'iron';
  const showIronOverlay = ironOverlay && !ironPrimary;
  const enrichmentOn = layer === 'enrichment';
  const ironOn = ironPrimary || showIronOverlay;
  const currentLayerQuery = useMemo(
    () => layerQuery({ layer, gene: selectedGene, geneSet, disease }),
    [disease, geneSet, layer, selectedGene],
  );

  const [data, setData] = useState(null);
  const [activeView, setActiveView] = useState(['network', 'pathways'].includes(INITIAL_URL.get('view')) ? INITIAL_URL.get('view') : 'brain');
  const [selectedRegion, setSelectedRegion] = useState(null);
  const [searchResults, setSearchResults] = useState(null);
  const [aiVisible, setAiVisible] = useState(false);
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
  const primarySurfaceQuery = useMemo(
    () => (view3d === 'surface'
      ? surfaceQuery({ layer, gene: selectedGene, geneSet, disease, categories: activeMapCategories })
      : null),
    [activeMapCategories, disease, geneSet, layer, selectedGene, view3d],
  );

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
    layerInfo,
    layerData,
    layerError,
    error,
  } = useFerroAtlas(selectedGene, {
    templateId,
    categories: activeMapCategories,
    smoothingFwhm: smoothingEnabled ? 6 : 0,
    enableGeneMap: activeMapCategories.length > 0,
    layerQuery: currentLayerQuery,
    layerMode,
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

  useEffect(() => {
    const driverGenes = groups.driver?.genes || [];
    if (driverGenes.length) setGeneSet((current) => current || driverGenes.join(', '));
  }, [groups]);

  const layerOptions = layerInfo?.layers || [{ id: 'enrichment', label: 'Set enrichment (Region Z)' }];
  const layerLabel = layerOptions.find((option) => option.id === layer)?.label || layer;
  // Short heading for the stage; the full layer name goes in the eyebrow above it.
  const hudSubject = !layerMode || layer === 'expression'
    ? selectedGene
    : layer === 'geneset'
      ? `Gene set (${layerData?.used_genes?.length ?? 0})`
      : layer === 'iron'
        ? 'Iron (QSM)'
        : ((layerInfo?.diseases || []).find((option) => option.id === disease)?.label || disease).replace(/\s*\(.*\)$/, '');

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

  const layerRegions = useMemo(
    () => (layerMode ? regionsAboveThreshold(layerData?.regions, threshold) : []),
    [layerData, layerMode, threshold],
  );
  const visibleCount = layerMode ? layerRegions.length : visibleRows.length;

  useEffect(() => {
    const sliceMeta = selectedTemplate?.slices?.[orientation];
    if (!sliceMeta) return;

    const focusRows = layerMode
      ? (layerRegions.length ? layerRegions : layerData?.regions || [])
      : (visibleRows.length ? visibleRows : filteredRows);
    if (!autoCenter || !focusRows.length) {
      setSlicePositions((current) => mergeSlicePositions(current, {
        [orientation]: Math.min(current[orientation] ?? sliceMeta.default ?? 0, sliceMeta.max || 0),
      }));
      return;
    }

    const topRow = focusRows[0];
    const voxel = mniToVoxel(selectedTemplate.inverse_affine, topRow.centroid || [topRow.x, topRow.y, topRow.z]);
    const axisIndex = sliceMeta.axis === 'X' ? 0 : sliceMeta.axis === 'Y' ? 1 : 2;
    const nextSlice = Math.max(0, Math.min(sliceMeta.max || 0, voxel[axisIndex]));
    setSlicePositions((current) => mergeSlicePositions(current, { [orientation]: nextSlice }));
  }, [autoCenter, filteredRows, layerData, layerMode, layerRegions, orientation, selectedTemplate, visibleRows]);

  useEffect(() => {
    const params = new URLSearchParams({
      gene: selectedGene,
      view: activeView,
      orientation,
      template: templateId,
      z: threshold.toFixed(2),
      slice: String(sliceIndex),
    });
    if (layerMode) params.set('layer', layer);
    if (showIronOverlay) params.set('iron', '1');
    if (view3d) params.set('view3d', view3d);
    if (layer === 'atrophy') params.set('disease', disease);
    if (layer === 'geneset') params.set('genes', parseGeneSet(geneSet).join(','));
    const timer = setTimeout(() => {
      window.history.replaceState(null, '', `${window.location.pathname}?${params}${window.location.hash}`);
    }, 250);
    return () => clearTimeout(timer);
  }, [activeView, disease, geneSet, layer, layerMode, orientation, selectedGene, showIronOverlay, sliceIndex, templateId, threshold, view3d]);

  const topValue = layerMode ? layerRegions[0]?.score : visibleRows[0]?.z_score;
  const topScore = topValue === undefined ? '0.00' : Number(topValue).toFixed(2);
  const stageError = error || geneMapError || (layerMode ? layerError : '');

  useEffect(() => {
    if (!showIronOverlay || !selectedTemplate) {
      setIronMap(null);
      return undefined;
    }
    const controller = new AbortController();
    const params = new URLSearchParams({
      layer: 'iron',
      template: selectedTemplate.id,
      smoothing_fwhm: smoothingEnabled ? '6' : '0',
    });
    readJson(`${API_BASE}/layer-map?${params}`, controller.signal)
      .then(setIronMap)
      .catch((fetchError) => {
        if (fetchError.name !== 'AbortError') setIronMap(null);
      });
    return () => controller.abort();
  }, [selectedTemplate, showIronOverlay, smoothingEnabled]);

  // Warm overlay = the selected layer; cool overlay = iron (as the selected layer or added on top).
  const warmMap = ironPrimary ? null : geneMap;
  const coolMap = ironPrimary ? geneMap : showIronOverlay ? ironMap : null;

  function toggleEnrichmentView() {
    if (enrichmentOn) {
      // Keep at least one map: turning enrichment off leaves iron on its own.
      if (ironOn) {
        setLayer('iron');
        setIronOverlay(false);
      }
      return;
    }
    if (ironPrimary) setIronOverlay(true);
    setLayer('enrichment');
  }

  function toggleIronView() {
    if (!ironPrimary) setIronOverlay((current) => !current);
  }

  const fallbackSliceUrl = useMemo(() => {
    if (!selectedTemplate) return '';
    const params = new URLSearchParams({
      template: selectedTemplate.id,
      orientation,
      index: String(sliceIndex),
      threshold: String(threshold),
      annotations: 'false',
    });
    // The backend paints the cached map slices; enrichment additionally draws gene markers.
    if (warmMap?.map_id) params.set('map_id', warmMap.map_id);
    if (coolMap?.map_id) params.set('cool_map_id', coolMap.map_id);
    if (!layerMode) {
      params.set('gene', selectedGene);
      if (activeMapCategories.length) {
        params.set('categories', activeMapCategories.join(','));
      }
    }
    return `${API_BASE}/mni/slice?${params.toString()}`;
  }, [activeMapCategories, coolMap, layerMode, orientation, selectedGene, selectedTemplate, sliceIndex, threshold, warmMap]);

  function exportCsv() {
    if (layerMode) {
      const header = ['label', 'hemisphere', 'value', 'score', 'unit', 'layer'];
      const lines = layerRegions.map((row) => [
        row.label, row.hemisphere, row.value, row.score, layerData?.unit, layer,
      ].map(csvCell).join(','));
      downloadBlob(new Blob([[header.join(','), ...lines].join('\n')], { type: 'text/csv' }), `${layer}_regions.csv`);
      return;
    }
    const header = ['gene', 'region', 'hemisphere', 'category', 'region_z', 'x', 'y', 'z'];
    const lines = visibleRows.map((row) => [
      row.gene || selectedGene, row.atlas_region, row.hemisphere, row.category, row.z_score, row.x, row.y, row.z,
    ].map(csvCell).join(','));
    downloadBlob(new Blob([[header.join(','), ...lines].join('\n')], { type: 'text/csv' }), `${selectedGene}_regions.csv`);
  }

  async function exportPng() {
    try {
      const response = await fetch(fallbackSliceUrl);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      downloadBlob(await response.blob(), `${selectedGene}_${orientation}_${sliceIndex}.png`);
    } catch (err) {
      console.error('PNG export failed:', err);
    }
  }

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

    const gene = effectiveData.genes.find((g) => g?.gene?.toLowerCase() === q);
    if (gene?.gene) {
      selectGene(gene.gene);
    }
    setSelectedRegion(effectiveData.regions.find((r) => r?.region?.toLowerCase() === q) || null);

    const results = searchFerroMap(effectiveData, q);
    setSearchResults(hasMeaningfulSearchResults(results) ? results : null);
  }

  function changeView(view) {
    setActiveView(view);
    // Picking Brain returns to the slice view, so drop any search overlay covering it.
    if (view === 'brain') setSearchResults(null);
  }

  const showKnowledge = activeView !== 'brain' || hasMeaningfulSearchResults(searchResults);
  const showAI = aiVisible && dataReady;
  const curatedEvidence = useMemo(
    () => (effectiveData.evidence || []).find((entry) => String(entry?.gene || '').toUpperCase() === selectedGene) || null,
    [effectiveData, selectedGene],
  );

  return (
    <main className="app-shell">
      <TopBar
        visibleCount={visibleCount}
        totalCount={layerMode ? layerData?.regions?.length || 0 : filteredRows.length}
        activeView={activeView}
        onViewChange={changeView}
        onSearch={handleSearch}
        aiVisible={showAI}
        onAIToggle={() => setAiVisible((v) => !v)}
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
        brainbrowserMode={view3d === 'volume'}
        onBrainbrowserModeChange={(on) => setView3d(on ? 'volume' : '')}
        surfaceMode={view3d === 'surface'}
        onSurfaceModeChange={(on) => setView3d(on ? 'surface' : '')}
        threshold={threshold}
        maxThreshold={maxThreshold}
        onThresholdChange={setThreshold}
        autoCenter={autoCenter}
        onAutoCenterChange={setAutoCenter}
        includeCombined={includeCombined}
        onIncludeCombinedChange={setIncludeCombined}
        smoothingEnabled={smoothingEnabled}
        onSmoothingChange={setSmoothingEnabled}
        layer={layer}
        layerOptions={layerOptions}
        onLayerChange={setLayer}
        disease={disease}
        diseases={layerInfo?.diseases || []}
        onDiseaseChange={setDisease}
        geneSet={geneSet}
        onGeneSetApply={setGeneSet}
        enrichmentOn={enrichmentOn}
        ironOn={ironOn}
        onToggleEnrichment={toggleEnrichmentView}
        onToggleIron={toggleIronView}
        layerData={layerData}
      />

      <section className="stage-shell">
        <div className="stage-shell__backdrop" />

        <div className="stage-hud">
          <div className="stage-hud__heading">
            <span className="stage-hud__eyebrow">{layerMode ? layerLabel : 'ABAGEN + FAIR + MNI152'}</span>
            <h2 className={hudSubject.length > 14 ? 'is-long' : ''}>{hudSubject}</h2>
          </div>
          <div className="stage-hud__stats">
            <span>{selectedTemplate?.label || 'MNI template'}</span>
            <span>{orientation}</span>
            <span>{smoothingEnabled ? 'Smoothed 6 mm' : 'Raw map'}</span>
            {layerMode ? (
              <span title="Highest layer score (z across regions) among visible regions">Top score {topScore}</span>
            ) : (
              <span title="Highest region enrichment Z among visible regions">Top Region Z {topScore}</span>
            )}
            <div className="export-actions">
              <button type="button" onClick={exportCsv} disabled={!visibleCount}>CSV</button>
              <button type="button" onClick={exportPng} disabled={!fallbackSliceUrl}>PNG</button>
            </div>
          </div>
        </div>

        {!dataReady ? (
          <div className="static-mni-slice">
            <div className="scene-placeholder">Loading FerroMap...</div>
          </div>
        ) : selectedTemplate && (
          view3d === 'surface' ? (
            <div className="brainbrowser-stage">
              <Suspense fallback={<div className="scene-placeholder">Loading cortical surface...</div>}>
                <SurfaceViewer
                  primaryQuery={primarySurfaceQuery}
                  showIron={showIronOverlay}
                  threshold={threshold}
                  subject={hudSubject}
                />
              </Suspense>
            </div>
          ) : view3d === 'volume' ? (
            <div className="brainbrowser-stage">
              <Suspense fallback={<div className="scene-placeholder">Loading 3D viewer...</div>}>
              <NiivueViewer
                template={selectedTemplate}
                geneMap={warmMap}
                coolMap={coolMap}
                selectedGene={selectedGene}
                threshold={threshold}
                activeOrientation={orientation}
                slicePositions={slicePositions}
                onSlicePositionsChange={handleViewerSlicePositions}
                onOrientationChange={setOrientation}
                loading={metadataLoading || geneLoading || geneMapLoading}
                error={stageError}
                hasActiveOverlay={layerMode || activeMapCategories.length > 0}
                fallbackImageUrl={fallbackSliceUrl}
                fallbackOrientation={orientation}
                fallbackTemplate={selectedTemplate}
              />
              </Suspense>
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
              data={effectiveData}
              searchResults={searchResults}
              activeView={activeView}
              onViewChange={changeView}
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
                : !layerMode && activeMapCategories.length === 0
                  ? 'Enable at least one FAIR gene class to render the region enrichment map.'
                  : `${visibleCount} highlighted region${visibleCount === 1 ? '' : 's'} above threshold.`}
          </div>

          {ironOn && !ironPrimary ? (
            <div className="legend" title="Each bar runs from low (left) to high (right) score">
              <strong>{enrichmentOn ? 'Enrichment' : layerLabel}</strong>
              <div className="legend__bar legend__bar--short" />
              <strong>Iron</strong>
              <div className="legend__bar legend__bar--short legend__bar--iron" />
            </div>
          ) : (
            <div className="legend">
              {ironPrimary && <strong>Iron</strong>}
              <span>Low</span>
              <div className={`legend__bar ${ironPrimary ? 'legend__bar--iron' : ''}`} />
              <span>High</span>
            </div>
          )}

          {/* Gene-class chips only make sense for gene-based maps shown on their own. */}
          {!ironOn && layer !== 'atrophy' && (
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
          )}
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
        curatedEvidence={curatedEvidence}
        network={network}
        networkLoading={networkLoading}
        networkError={networkError}
        selectedGene={selectedGene}
        onGeneSelect={selectGene}
        includeCombined={includeCombined}
        summary={summary}
        geneRows={geneRows}
        knownGenes={allMappedGenes}
        layer={layer}
        layerData={layerData}
        layerRegions={layerRegions}
        layerSources={layerInfo?.sources || []}
        correlationQuery={layer === 'geneset' ? `genes=${encodeURIComponent(parseGeneSet(geneSet).join(','))}` : `gene=${encodeURIComponent(selectedGene)}`}
      />

      {/* AI Assistant floating panel */}
      <AIAssistantPanel data={effectiveData} visible={showAI} onClose={() => setAiVisible(false)} />
    </main>
  );
}
