/**
 * Compliance rules that apply to a property: its nation and, when a rule names them, its strategy.
 * A rule tied to a licensing area is added by the server for homes inside one (server/src/domain/licences.js),
 * so it is left out here unless `areas` is asked for.
 */
export const rulesFor = (rules, p, { areas = false } = {}) => (rules || []).filter((r) => (areas || !r.area)
  && (!r.nations || r.nations.includes(p.nation)) && (!r.strategies?.length || r.strategies.includes(p.strategy || 'single_let')));
