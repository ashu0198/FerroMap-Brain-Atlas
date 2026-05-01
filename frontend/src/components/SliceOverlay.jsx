import { getDisplayDimensions } from '../lib/brain';

export default function SliceOverlay({ imageUrl, template, orientation }) {
  const [width, height] = getDisplayDimensions(template?.shape, orientation);

  return (
    <div className="slice-overlay" style={{ aspectRatio: `${width} / ${height}` }}>
      <img src={imageUrl} alt={`${template?.label || 'MNI152'} ${orientation} slice`} />
    </div>
  );
}
