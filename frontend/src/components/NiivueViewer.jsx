import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, Crosshair, LoaderCircle } from 'lucide-react';
import { Niivue, SHOW_RENDER, SLICE_TYPE } from '@niivue/niivue';
import { API_BASE, ORIENTATION_META } from '../constants';
import SliceOverlay from './SliceOverlay';

const ORIENTATION_KEYS = ['axial', 'coronal', 'sagittal'];
// Niivue reports the clicked tile as SLICE_TYPE (0 axial, 1 coronal, 2 sagittal).
const SLICE_TYPE_TO_ORIENTATION = ['axial', 'coronal', 'sagittal'];

function applyAffine(matrix, point) {
  return [0, 1, 2].map((row) => (
    matrix[row][0] * point[0] + matrix[row][1] * point[1] + matrix[row][2] * point[2] + matrix[row][3]
  ));
}

// Template voxel indices follow backend ORIENTATION_AXES: sagittal=i (X), coronal=j (Y), axial=k (Z).
function slicePositionsToMm(template, slicePositions) {
  const voxel = [slicePositions.sagittal, slicePositions.coronal, slicePositions.axial].map((value) => Math.round(Number(value) || 0));
  return applyAffine(template.affine, voxel);
}

function mmToSlicePositions(template, mm) {
  const [i, j, k] = applyAffine(template.inverse_affine, mm).map(Math.round);
  return { sagittal: i, coronal: j, axial: k };
}

function sameSlicePositions(left, right) {
  if (!left || !right) return false;
  return ORIENTATION_KEYS.every((orientation) => Number(left[orientation] ?? 0) === Number(right[orientation] ?? 0));
}

// Overlays sit at volumes[1..]; rangeMaxes is aligned with that order.
function applyThreshold(nv, threshold, rangeMaxes) {
  const overlays = nv?.volumes?.slice(1) || [];
  if (!overlays.length) return;
  const calMin = Math.max(0, Number(threshold) || 0);
  overlays.forEach((overlay, index) => {
    overlay.cal_min = calMin;
    overlay.cal_max = Math.max(calMin + 0.05, Number(rangeMaxes[index]) || calMin + 1);
  });
  nv.updateGLVolume();
}

export default function NiivueViewer({
  template,
  geneMap,
  coolMap,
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
  const canvasRef = useRef(null);
  const nvRef = useRef(null);
  const loadTokenRef = useRef(0);
  const loadChainRef = useRef(Promise.resolve());
  const latestRef = useRef({});
  const [viewerReady, setViewerReady] = useState(false);
  const [volumesLoaded, setVolumesLoaded] = useState(false);
  const [viewerError, setViewerError] = useState('');
  const [viewerStatus, setViewerStatus] = useState('Initializing WebGL2 viewer...');

  // Niivue callbacks are bound once; read the latest props through a ref.
  latestRef.current = {
    template,
    threshold,
    slicePositions,
    rangeMaxes: [],
    onSlicePositionsChange,
    onOrientationChange,
  };

  useEffect(() => {
    let disposed = false;
    const nv = new Niivue({
      backColor: [0.02, 0.063, 0.102, 1],
      show3Dcrosshair: true,
      crosshairColor: [0.37, 0.65, 1, 1],
      multiplanarShowRender: SHOW_RENDER.ALWAYS,
      isColorbar: false,
      logLevel: 'error',
      loadingText: '',
      // The PNG slice view draws voxel i=0 (MNI x=+90, right) on the left; keep both views radiological.
      isRadiologicalConvention: true,
    });

    nv.onLocationChange = (location) => {
      const latest = latestRef.current;
      if (!latest.template || !location?.mm) return;
      const orientation = SLICE_TYPE_TO_ORIENTATION[location.axCorSag];
      if (orientation) latest.onOrientationChange?.(orientation);
      const next = mmToSlicePositions(latest.template, location.mm);
      if (!sameSlicePositions(next, latest.slicePositions)) {
        latest.onSlicePositionsChange?.(next);
      }
    };

    nv.attachToCanvas(canvasRef.current)
      .then(() => {
        if (disposed) return;
        nv.setSliceType(SLICE_TYPE.MULTIPLANAR);
        nvRef.current = nv;
        setViewerReady(true);
      })
      .catch((initError) => {
        if (disposed) return;
        setViewerError(initError?.message || 'WebGL2 viewer could not be initialized.');
      });

    return () => {
      disposed = true;
      loadTokenRef.current += 1;
      nvRef.current = null;
      setViewerReady(false);
      setVolumesLoaded(false);
      nv.cleanup();
    };
  }, []);

  const templateUrl = template?.file_url ? `${API_BASE}${template.file_url}` : '';
  const overlayUrl = hasActiveOverlay && geneMap?.nifti_url ? `${API_BASE}${geneMap.nifti_url}` : '';
  const coolUrl = coolMap?.nifti_url ? `${API_BASE}${coolMap.nifti_url}` : '';
  const rangeMaxes = [
    ...(overlayUrl ? [geneMap?.value_range?.max] : []),
    ...(coolUrl ? [coolMap?.value_range?.max] : []),
  ];
  latestRef.current.rangeMaxes = rangeMaxes;
  const rangeKey = rangeMaxes.join(',');

  useEffect(() => {
    const nv = nvRef.current;
    if (!viewerReady || !nv || !templateUrl) return;

    const token = ++loadTokenRef.current;
    const volumes = [{ url: templateUrl, colormap: 'gray', opacity: 1 }];
    if (overlayUrl) {
      volumes.push({ url: overlayUrl, colormap: 'warm', opacity: 0.75 });
    }
    if (coolUrl) {
      volumes.push({ url: coolUrl, colormap: 'electric_blue', opacity: 0.7 });
    }
    setVolumesLoaded(false);
    setViewerError('');
    setViewerStatus(overlayUrl || coolUrl ? `Rendering ${selectedGene} as a continuous brain map...` : 'Loading MNI template...');

    // Serialize loads: concurrent loadVolumes calls on one instance can interleave their volume lists.
    loadChainRef.current = loadChainRef.current.then(async () => {
      if (token !== loadTokenRef.current) return;
      try {
        await nv.loadVolumes(volumes);
        if (token !== loadTokenRef.current) return;
        const latest = latestRef.current;
        applyThreshold(nv, latest.threshold, latest.rangeMaxes);
        if (latest.template && latest.slicePositions) {
          nv.scene.crosshairPos = nv.mm2frac(slicePositionsToMm(latest.template, latest.slicePositions), 0, true);
          nv.drawScene();
        }
        setVolumesLoaded(true);
        setViewerStatus('Click to move the synchronized crosshair across all planes.');
      } catch (loadError) {
        if (token !== loadTokenRef.current) return;
        setViewerError(loadError?.message || 'Volumes could not be loaded.');
      }
    });
  }, [viewerReady, templateUrl, overlayUrl, coolUrl, selectedGene]);

  useEffect(() => {
    if (!volumesLoaded) return;
    applyThreshold(nvRef.current, threshold, latestRef.current.rangeMaxes);
  }, [volumesLoaded, threshold, rangeKey]);

  useEffect(() => {
    const nv = nvRef.current;
    if (!volumesLoaded || !nv || !template?.affine || !slicePositions) return;
    // Skip when the crosshair already sits on these voxels (e.g. the echo of our own onLocationChange).
    const current = mmToSlicePositions(template, nv.frac2mm(nv.scene.crosshairPos, 0, true));
    if (sameSlicePositions(current, slicePositions)) return;
    nv.scene.crosshairPos = nv.mm2frac(slicePositionsToMm(template, slicePositions), 0, true);
    nv.drawScene();
  }, [volumesLoaded, template, slicePositions]);

  const planeBadges = useMemo(
    () => ORIENTATION_KEYS.map((orientation) => ({
      id: orientation,
      label: ORIENTATION_META[orientation].label,
      index: Math.round(Number(slicePositions?.[orientation]) || 0),
    })),
    [slicePositions],
  );

  const failed = Boolean(error || viewerError);
  const statusTone = failed ? 'is-error' : loading ? 'is-loading' : '';
  const statusMessage = error
    || viewerError
    || (loading
      ? `Generating voxel map for ${selectedGene}...`
      : !hasActiveOverlay && !coolUrl
        ? 'Enable at least one FAIR gene group to project a voxel-level map.'
        : viewerStatus);
  const showFallbackSlice = Boolean(fallbackImageUrl && fallbackTemplate && (loading || !volumesLoaded || viewerError));

  return (
    <div className="volume-viewer">
      <div className="volume-viewer__planes">
        {planeBadges.map((plane) => (
          <button
            key={plane.id}
            type="button"
            className={`volume-viewer__plane ${activeOrientation === plane.id ? 'is-active' : ''}`}
            onClick={() => onOrientationChange?.(plane.id)}
          >
            <span>{plane.label}</span>
            <strong>{plane.index}</strong>
          </button>
        ))}
      </div>

      <div className={`volume-viewer__canvas ${volumesLoaded && !viewerError ? '' : 'is-hidden'}`}>
        <canvas ref={canvasRef} aria-label={`${selectedGene} volume viewer`} />
      </div>

      {showFallbackSlice && (
        <div className="volume-viewer__fallback">
          <SliceOverlay
            imageUrl={fallbackImageUrl}
            template={fallbackTemplate}
            orientation={fallbackOrientation}
          />
        </div>
      )}

      {(loading || failed) && (
        <div className="volume-viewer__empty">
          <div>
            <strong>{selectedGene}</strong>
            <span>{statusMessage}</span>
          </div>
        </div>
      )}

      <div className="volume-viewer__footer">
        <div className={`volume-viewer__status ${statusTone}`}>
          {failed ? (
            <AlertCircle size={16} strokeWidth={2} />
          ) : loading ? (
            <LoaderCircle className="spin" size={16} strokeWidth={2} />
          ) : (
            <Crosshair size={16} strokeWidth={2} />
          )}
          <span>{statusMessage}</span>
        </div>

        <div className="volume-viewer__hint">
          Click to move the crosshair. Scroll to change slice. Right-drag to adjust contrast.
        </div>
      </div>
    </div>
  );
}
