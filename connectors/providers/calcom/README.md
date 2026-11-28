# calcom — not adapted (skipped on purpose)

Source: `calcom/cal-mcp` @ `b0e6bf95b6de90c064b24824a4e73039d83bfc3b` (no licence file found in the clone). `src/tools.ts` is a generated wrapper of the Cal.com REST API (core tools: `getBooking(s)`, `createBooking`, `rescheduleBooking`, `cancelBooking`, `getEventTypes`…, auth via `CAL_API_KEY`).

Why no adapter in V0.3:
- `calendar.slot_search / appointment_create / appointment_list / appointment_cancel` manifests (spa pack, mock) appeared while this work was running. They are spa-shaped: `serviceCode`, `staffId`, `roomId` and `expectedPriceMinor` (price must come from the tool) have no clean Cal.com counterpart (Cal.com has event types/attendees; rooms and tool-owned pricing are not part of the tools read in `cal-mcp`). A mapping would require inventing contract.
- I read only the tool list/README of `cal-mcp` (a generated wrapper over the Cal.com REST API), not the request/response schemas in detail, so any adapter would be unverified.
- `pms.*` tools model room inventory and are not applicable.
Revisit with a decision on how `serviceCode→eventTypeId`, `staffId→host` and price are mapped; start from Cal.com tools `getEventTypes`, `createBooking`, `cancelBooking`, `getBookings` (shapes unverified).
