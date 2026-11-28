// booking-com: STUB (status draft). Requires Booking.com Connectivity Partner approval; no endpoints implemented, no network.
import { ConnectorError } from '../_vn/transport.mjs';
export const PROVIDER = 'booking-com';
export function createBookingComAdapter() {
  const locked = () => { throw new ConnectorError('NOT_IMPLEMENTED', 'booking-com: connectivity-partner approval required; stub only', { provider: PROVIDER }); };
  return { providerId: PROVIDER, tools: { 'pms.availability_search': locked }, proposed: {} };
}
