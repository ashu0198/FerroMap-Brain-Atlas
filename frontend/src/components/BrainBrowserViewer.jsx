import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { AlertCircle, Crosshair, LoaderCircle } from 'lucide-react';
import { API_BASE, ORIENTATION_META } from '../constants';
import SliceOverlay from './SliceOverlay';

const AXIS_TO_ORIENTATION = {
  xspace: 'sagittal',
  yspace: 'coronal',
  zspace: 'axial',
};

const STRUCTURAL_MAP_URL = '/brainbrowser/color-maps/gray-scale.txt';
const EXPRESSION_MAP_URL = '/brainbrowser/color-maps/spectral.txt';

const HIDDEN_TEMPLATE = `
  <div class="brainbrowser-layer brainbrowser-layer--hidden">
    <div class="brainbrowser-hidden-insert"></div>
  </div>
`;

const OVERLAY_TEMPLATE = `
  <div class="brainbrowser-layer">
    <div class="brainbrowser-overlay-insert"></div>
  </div>
`;

function loadBrainBrowser() {
  if (window.BrainBrowser?.VolumeViewer) {
    return Promise.resolve(window.BrainBrowser);
  }

  if (!window.__ferroBrainBrowserLoader) {
    window.__ferroBrainBrowserLoader = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = '/brainbrowser/brainbrowser.volume-viewer.min.js';
      script.async = true;
      script.onload = () => resolve(window.BrainBrowser);
      script.onerror = () => reject(new Error('BrainBrowser could not be loaded from the local workspace assets.'));
      document.head.appendChild(script);
    });
  }

  return window.__ferroBrainBrowserLoader;
}

function configureBrainBrowser(brainBrowser) {
  if (!brainBrowser || brainBrowser.__ferroConfigured) {
    return brainBrowser;
  }

  brainBrowser.config.set('color_maps', [
    { name: 'Gray', url: STRUCTURAL_MAP_URL, cursor_color: '#5ea7ff' },
    { name: 'Spectral', url: EXPRESSION_MAP_URL, cursor_color: '#ffffff' },
  ]);

  brainBrowser.__ferroConfigured = true;
  return brainBrowser;
}

function readSlicePositions(viewer) {
  const volume = viewer?.volumes?.[viewer.volumes.length - 1] || viewer?.volumes?.[0];
  if (!volume?.position) return null;

  return {
    sagittal: Math.round(Number(volume.position.xspace) || 0),
    coronal: Math.round(Number(volume.position.yspace) || 0),
    axial: Math.round(Number(volume.position.zspace) || 0),
  };
}

function sameSlicePositions(left, right) {
  if (!left || !right) return false;
  return ['axial', 'coronal', 'sagittal'].every(
    (orientation) => Number(left[orientation] ?? 0) === Number(right[orientation] ?? 0),
  );
}

function applySlicePositions(viewer, slicePositions) {
  if (!viewer?.volumes?.length || !slicePositions) return;

  const i = Math.round(Number(slicePositions.sagittal) || 0);
  const j = Math.round(Number(slicePositions.coronal) || 0);
  const k = Math.round(Number(slicePositions.axial) || 0);

  viewer.volumes.forEach((volume) => {
    if (!volume?.setVoxelCoords) return;
    volume.setVoxelCoords(i, j, k);
    volume.display?.forEach((panel) => {
      panel.updated = true;
      panel.updateSlice();
    });
  });

  viewer.redrawVolumes?.();
}

function applyThreshold(viewer, threshold, rangeMax) {
  const geneVolume = viewer?.volumes?.[1];
  if (!geneVolume) return;

  const nextMin = Math.max(0, Number(threshold) || 0);
  const fallbackMax = Number(geneVolume.getVoxelMax?.() || nextMin + 1);
  const nextMax = Math.max(nextMin + 0.05, Number(rangeMax) || fallbackMax);

  geneVolume.intensity_min = nextMin;
  geneVolume.intensity_max = nextMax;

  const overlayVolume = viewer?.volumes?.[viewer.volumes.length - 1];
  if (overlayVolume?.blend_ratios?.length >= 2) {
    overlayVolume.blend_ratios[0] = 0.68;
    overlayVolume.blend_ratios[1] = 0.84;
  }

  viewer.redrawVolumes?.();
}

function resetViewer(viewer) {
  if (!viewer) return;
  viewer.volumes = [];
  viewer.containers = [];
  viewer.active_panel = null;
  if (viewer.dom_element) {
    viewer.dom_element.innerHTML = '';
  }
}

function countPanels(viewer) {
  return viewer?.dom_element?.querySelectorAll?.('canvas.slice-display')?.length || 0;
}

function decoratePanels(viewer, activeOrientation, orientationChangeRef, sliceChangeRef) {
  const overlayVolume = viewer?.volumes?.[viewer.volumes.length - 1];
  if (!overlayVolume?.display) return;

  ['xspace', 'yspace', 'zspace'].forEach((axisName) => {
    const panel = overlayVolume.display.getPanel(axisName);
    if (!panel?.canvas) return;

    const orientation = AXIS_TO_ORIENTATION[axisName];
    panel.canvas.dataset.orientation = orientation;
    panel.canvas.classList.toggle('is-focus', orientation === activeOrientation);

    if (panel.__ferroBound) return;

    const syncSlices = () => {
      const nextSlices = readSlicePositions(viewer);
      if (nextSlices) {
        sliceChangeRef.current?.(nextSlices);
      }
    };

    panel.addEventListener('cursorupdate', syncSlices);
    panel.addEventListener('sliceupdate', syncSlices);
    panel.canvas.addEventListener('mousedown', () => orientationChangeRef.current?.(orientation));
    panel.canvas.addEventListener('touchstart', () => orientationChangeRef.current?.(orientation), { passive: true });
    panel.__ferroBound = true;
  });
}

export default function BrainBrowserViewer({
  template,
  geneMap,
  selectedGene,
  threshold,
  activeOrientation,
  slicePositions,
  onSlicePositionsChange,
  onOrientationChange,
  loading,
  error,
  hasActiveOverlay,
  fallbackImageUrl,
  fallbackOrientation,
  fallbackTemplate,
}) {
  const mountRef = useRef(null);
  const viewerRef = useRef(null);
  const loadTokenRef = useRef(0);
  const orientationChangeRef = useRef(onOrientationChange);
  const sliceChangeRef = useRef(onSlicePositionsChange);
  const latestStateRef = useRef({
    activeOrientation,
    slicePositions,
    threshold,
  });
  const [viewerReady, setViewerReady] = useState(false);
  const [viewerError, setViewerError] = useState('');
  const [viewerStatus, setViewerStatus] = useState('Loading local BrainBrowser assets...');
  const [panelCount, setPanelCount] = useState(0);

  const instanceId = useId().replace(/[:]/g, '');
  const viewerContainerId = `brainbrowser-viewer-${instanceId}`;
  const hiddenTemplateId = `brainbrowser-hidden-template-${instanceId}`;
  const overlayTemplateId = `brainbrowser-overlay-template-${instanceId}`;

  useEffect(() => {
    orientationChangeRef.current = onOrientationChange;
  }, [onOrientationChange]);

  useEffect(() => {
    sliceChangeRef.current = onSlicePositionsChange;
  }, [onSlicePositionsChange]);

  useEffect(() => {
    latestStateRef.current = {
      activeOrientation,
      slicePositions,
      threshold,
    };
  }, [activeOrientation, slicePositions, threshold]);

  useEffect(() => {
    let disposed = false;

    async function initializeViewer() {
      try {
        setViewerError('');
        setViewerStatus('Loading local BrainBrowser assets...');

        const brainBrowser = configureBrainBrowser(await loadBrainBrowser());
        if (disposed || !mountRef.current || !brainBrowser?.VolumeViewer) return;

        brainBrowser.VolumeViewer.start(viewerContainerId, (viewer) => {
          if (disposed) return;
          viewerRef.current = viewer;
          viewer.synced = true;
          viewer.setDefaultPanelSize(320, 320);
          viewer.loadDefaultColorMapFromURL(STRUCTURAL_MAP_URL, '#5ea7ff', () => {
            if (disposed) return;
            setViewerReady(true);
            setViewerStatus('BrainBrowser ready.');
          });
        });
      } catch (loadError) {
        if (disposed) return;
        setViewerReady(false);
        setViewerError(loadError.message || 'BrainBrowser could not be initialized.');
      }
    }

    initializeViewer();

    return () => {
      disposed = true;
      setViewerReady(false);
      if (viewerRef.current) {
        resetViewer(viewerRef.current);
      }
      viewerRef.current = null;
      setPanelCount(0);
      if (mountRef.current) {
        mountRef.current.innerHTML = '';
      }
    };
  }, [viewerContainerId]);

  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || hasActiveOverlay || loading) return;
    resetViewer(viewer);
    setPanelCount(0);
    setViewerStatus('Enable at least one gene group to render the heatmap overlay.');
  }, [hasActiveOverlay, loading]);

  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewerReady || !viewer || !template?.brainbrowser_url || !geneMap?.nifti_url || !hasActiveOverlay) {
      return;
    }

    let disposed = false;
    const loadToken = ++loadTokenRef.current;
    setViewerError('');
    setViewerStatus(`Rendering ${selectedGene} as a continuous brain map...`);

    resetViewer(viewer);
    setPanelCount(0);
    viewer.loadVolumes({
      volumes: [
        {
          type: 'nifti1',
          nii_url: `${API_BASE}${template.brainbrowser_url}`,
          template: {
            element_id: hiddenTemplateId,
            viewer_insert_class: 'brainbrowser-hidden-insert',
          },
        },
        {
          type: 'nifti1',
          nii_url: `${API_BASE}${geneMap.nifti_url}`,
          template: {
            element_id: hiddenTemplateId,
            viewer_insert_class: 'brainbrowser-hidden-insert',
          },
        },
      ],
      overlay: {
        template: {
          element_id: overlayTemplateId,
          viewer_insert_class: 'brainbrowser-overlay-insert',
        },
      },
      complete: () => {
        if (disposed || loadToken !== loadTokenRef.current) return;

        viewer.synced = true;
        viewer.loadVolumeColorMapFromURL(0, STRUCTURAL_MAP_URL, '#5ea7ff', () => {
          if (disposed || loadToken !== loadTokenRef.current) return;

          viewer.loadVolumeColorMapFromURL(1, EXPRESSION_MAP_URL, '#ffffff', () => {
            if (disposed || loadToken !== loadTokenRef.current) return;

            decoratePanels(
              viewer,
              latestStateRef.current.activeOrientation,
              orientationChangeRef,
              sliceChangeRef,
            );
            applySlicePositions(viewer, latestStateRef.current.slicePositions);
            applyThreshold(viewer, latestStateRef.current.threshold, geneMap.value_range?.max);

            const nextSlices = readSlicePositions(viewer);
            if (nextSlices) {
              sliceChangeRef.current?.(nextSlices);
            }

            setPanelCount(countPanels(viewer));
            setViewerStatus('Crosshair, zoom, pan, and slice scrolling are synchronized.');
          });
        });
      },
    });

    return () => {
      disposed = true;
    };
  }, [
    geneMap?.map_id,
    geneMap?.nifti_url,
    geneMap?.value_range?.max,
    hasActiveOverlay,
    hiddenTemplateId,
    overlayTemplateId,
    selectedGene,
    template?.brainbrowser_url,
    viewerReady,
  ]);

  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || !geneMap?.map_id) return;
    applyThreshold(viewer, threshold, geneMap.value_range?.max);
  }, [geneMap?.map_id, geneMap?.value_range?.max, threshold]);

  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || !geneMap?.map_id) return;
    const currentSlices = readSlicePositions(viewer);
    if (!sameSlicePositions(currentSlices, slicePositions)) {
      applySlicePositions(viewer, slicePositions);
    }
  }, [geneMap?.map_id, slicePositions]);

  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer) return;
    decoratePanels(viewer, activeOrientation, orientationChangeRef, sliceChangeRef);
    setPanelCount(countPanels(viewer));
  }, [activeOrientation]);

  const planeBadges = useMemo(
    () => ['axial', 'coronal', 'sagittal'].map((orientation) => ({
      id: orientation,
      label: ORIENTATION_META[orientation].label,
      index: Math.round(Number(slicePositions?.[orientation]) || 0),
    })),
    [slicePositions],
  );

  const statusTone = error || viewerError ? 'is-error' : loading ? 'is-loading' : '';
  const statusMessage = error
    || viewerError
    || (!hasActiveOverlay
      ? 'Enable at least one FAIR gene group to project a voxel-level map.'
      : loading
        ? `Generating voxel map for ${selectedGene}...`
        : viewerStatus);
  const showFallbackSlice = Boolean(fallbackImageUrl && fallbackTemplate && (loading || panelCount === 0 || viewerError));

  return (
    <div className="brainbrowser-shell">
      <div className="brainbrowser-shell__planes">
        {planeBadges.map((plane) => (
          <button
            key={plane.id}
            type="button"
            className={`brainbrowser-shell__plane ${activeOrientation === plane.id ? 'is-active' : ''}`}
            onClick={() => onOrientationChange?.(plane.id)}
          >
            <span>{plane.label}</span>
            <strong>{plane.index}</strong>
          </button>
        ))}
      </div>

      <div ref={mountRef} id={viewerContainerId} className="brainbrowser-shell__viewer" />

      {showFallbackSlice && (
        <div className="brainbrowser-shell__fallback">
          <SliceOverlay
            imageUrl={fallbackImageUrl}
            template={fallbackTemplate}
            orientation={fallbackOrientation}
          />
        </div>
      )}

      {(loading || !hasActiveOverlay || error || viewerError) && (
        <div className="brainbrowser-shell__empty">
          <div>
            <strong>{selectedGene}</strong>
            <span>{statusMessage}</span>
          </div>
        </div>
      )}

      <div className="brainbrowser-shell__footer">
        <div className={`brainbrowser-shell__status ${statusTone}`}>
          {error || viewerError ? (
            <AlertCircle size={16} strokeWidth={2} />
          ) : loading ? (
            <LoaderCircle className="spin" size={16} strokeWidth={2} />
          ) : (
            <Crosshair size={16} strokeWidth={2} />
          )}
          <span>{statusMessage}</span>
        </div>

        <div className="brainbrowser-shell__hint">
          Click to move the crosshair. Scroll to zoom. Shift-drag to pan.
        </div>
      </div>

      <script id={hiddenTemplateId} type="x-volume-ui-template">
        {HIDDEN_TEMPLATE}
      </script>
      <script id={overlayTemplateId} type="x-volume-ui-template">
        {OVERLAY_TEMPLATE}
      </script>
    </div>
  );
}
