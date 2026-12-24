import { cx } from '../../components/ui.jsx';
import { useAuthImageUrl } from '../useAuthImage.js';

/** A property's photo as a small picture, or a grey box that says there is none (F-447). */
export default function PropertyPhoto({ property, className }) {
  const url = useAuthImageUrl(property.photo_id ? { id: property.photo_id, mime: 'image/*' } : null);
  const box = cx('shrink-0 rounded-md bg-paper ring-1 ring-inset ring-line', className);
  if (property.photo_id) return url ? <img src={url} alt="" className={cx(box, 'object-cover')} /> : <div className={box} />;
  return <div className={cx(box, 'flex items-center justify-center text-center text-2xs leading-tight text-muted')}>No photo</div>;
}
