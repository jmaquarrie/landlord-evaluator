import { Tag } from './ui.jsx';
import { isAuction } from '../lib/signals.js';

/** Sold by auction: different fees, deposits and deadlines, so it is marked wherever a listing shows (F-468). */
export default function AuctionTag({ listing }) {
  return isAuction(listing) ? <Tag tone="warning" title="The listing says this is sold by auction">Auction</Tag> : null;
}
