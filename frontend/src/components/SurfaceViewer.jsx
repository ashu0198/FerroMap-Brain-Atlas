import { useEffect, useRef, useState } from 'react';
import { AlertCircle, Brain, LoaderCircle } from 'lucide-react';
import { Niivue } from '@niivue/niivue';
import { API_BASE } from '../constants';
import { readJson } from '../hooks/useFerroAtlas';

const HEMISPHERES = ['lh', 'rh'];

// cal_min just above 0 keeps unknown/medial-wall vertices (value 0) uncoloured at threshold 0.
function calRange(threshold, max) {
  const calMin = Math.max(0.001, Number(threshold) || 0);
  return [calMin, Math.max(calMin + 0.05, Number(max) || calMin + 1)];
}

// Mesh layers per hemisphere: [primary, iron?]; the layer index matches `ranges`.
function applyThreshold(nv, threshold, ranges) {
  (nv?.meshes || []).forEach((mesh) => {
    ranges.forEach((max, index) => {
      if (!mesh.layers?.[index]) return;
      const [calMin, calMax] = calRange(threshold, max);
      mesh.layers[index].cal_max = calMax;
      nv.setMeshLayerProperty(mesh.id, index, 'cal_min', calMin);
    });
  });
}

export default function SurfaceViewer({ primaryQuery, showIron, threshold, subject }) {
  const canvasRef = useRef(null);
  const nvRef = useRef(null);
  const loadTokenRef = useRef(0);
  const loadChainRef = useRef(Promise.resolve());
  const latestRef = useRef({ threshold, ranges: [] });
  const [viewerReady, setViewerReady] = useState(false);
  const [meshesLoaded, setMeshesLoaded] = useState(false);
  const [loading, setLoading] = useState(false);
  const [viewerError, setViewerError] = useState('');
  latestRef.current.threshold = threshold;

  useEffect(() => {
    let disposed = false;
    const nv = new Niivue({
      backColor: [0.02, 0.063, 0.102, 1],
      isColorbar: false,
      isOrientCube: true,
      logLevel: 'error',
      loadingText: '',
    });
    nv.attachToCanvas(canvasRef.current)
      .then(() => {
        if (disposed) return;
        nv.setSliceType(nv.sliceTypeRender);
        nvRef.current = nv;
        setViewerReady(true);
      })
      .catch((initError) => {
        if (!disposed) setViewerError(initError?.message || 'WebGL2 viewer could not be initialized.');
      });
    return () => {
      disposed = true;
      loadTokenRef.current += 1;
      nvRef.current = null;
      nv.cleanup();
    };
  }, []);

  const ironQuery = showIron ? 'layer=iron' : '';

  useEffect(() => {
    const nv = nvRef.current;
    const token = ++loadTokenRef.current;
    setMeshesLoaded(false);
    setLoading(false);
    if (!viewerReady || !nv || !primaryQuery) return undefined;
    const controller = new AbortController();
    setLoading(true);
    setViewerError('');

    // Serialize loads like NiivueViewer: overlapping loadMeshes calls can interleave mesh lists.
    loadChainRef.current = loadChainRef.current.then(async () => {
      if (token !== loadTokenRef.current) return;
      try {
        const [primary, iron] = await Promise.all([
          readJson(`${API_BASE}/surface?${primaryQuery}`, controller.signal),
          ironQuery ? readJson(`${API_BASE}/surface?${ironQuery}`, controller.signal) : null,
        ]);
        if (token !== loadTokenRef.current) return;
        const primaryIsIron = primaryQuery.startsWith('layer=iron');
        const sources = [[primary, primaryIsIron ? 'electric_blue' : 'warm', 1], ...(iron ? [[iron, 'electric_blue', 0.8]] : [])];
        const ranges = sources.map(([info]) => info.value_range?.max);
        const { threshold: currentThreshold } = latestRef.current;
        await nv.loadMeshes(HEMISPHERES.map((hemi) => ({
          url: `${API_BASE}${primary.mesh_urls[hemi]}`,
          layers: sources.map(([info, colormap, opacity]) => {
            const [calMin, calMax] = calRange(currentThreshold, info.value_range?.max);
            return { url: `${API_BASE}${info.value_urls[hemi]}`, colormap, opacity, cal_min: calMin, cal_max: calMax };
          }),
        })));
        if (token !== loadTokenRef.current) return;
        latestRef.current.ranges = ranges;
        applyThreshold(nv, latestRef.current.threshold, ranges);
        setMeshesLoaded(true);
      } catch (loadError) {
        if (token !== loadTokenRef.current || loadError?.name === 'AbortError') return;
        setViewerError(loadError?.message || 'Surface could not be loaded.');
      } finally {
        if (token === loadTokenRef.current) setLoading(false);
      }
    });
    return () => controller.abort();
  }, [viewerReady, primaryQuery, ironQuery]);

  useEffect(() => {
    if (meshesLoaded) applyThreshold(nvRef.current, threshold, latestRef.current.ranges);
  }, [meshesLoaded, threshold]);

  const statusMessage = viewerError
    || (!primaryQuery
      ? 'Enable at least one FAIR gene class (or pick a layer input) to paint the surface.'
      : loading
        ? `Loading cortical surface for ${subject}...`
        : 'Drag to rotate. Scroll to zoom.');
  const statusTone = viewerError ? 'is-error' : loading ? 'is-loading' : '';

  return (
    <div className="volume-viewer volume-viewer--surface">
      <div className={`volume-viewer__canvas ${meshesLoaded && !viewerError ? '' : 'is-hidden'}`}>
        <canvas ref={canvasRef} aria-label={`${subject} cortical surface viewer`} />
      </div>

      {(loading || viewerError || !primaryQuery) && (
        <div className="volume-viewer__empty">
          <div>
            <strong>{subject}</strong>
            <span>{statusMessage}</span>
          </div>
        </div>
      )}

      <div className="volume-viewer__footer">
        <div className={`volume-viewer__status ${statusTone}`}>
          {viewerError ? (
            <AlertCircle size={16} strokeWidth={2} />
          ) : loading ? (
            <LoaderCircle className="spin" size={16} strokeWidth={2} />
          ) : (
            <Brain size={16} strokeWidth={2} />
          )}
          <span>{statusMessage}</span>
        </div>

        <div className="volume-viewer__hint">
          Cortex only — subcortical regions (e.g. pallidum, caudate) are not on the surface. fsaverage5 inflated, DK parcels.
        </div>
      </div>
    </div>
  );
}
