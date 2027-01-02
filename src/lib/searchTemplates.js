export const snippets = [
  'postcode',
  'postcodeOutward',
  'location',
  'locationId',
  'radius',
  'minPrice',
  'maxPrice',
  'beds',
  'minBeds',
  'maxBeds',
  'baths',
  'maxBaths',
  'propertyType',
  'days',
  'keywords',
];
export function renderSites(template, config, sample = false) {
  const { pattern, locations = {} } = template;
  if (
    !/^https:\/\/[a-z0-9.-]+[/?]/i.test(pattern) ||
    /[#\\]/.test(pattern.replace(/#\/?$/, '')) ||
    pattern.replace(/\{\w+\}/g, '').match(/[{}]/)
  )
    throw Error('Use a public https:// URL with snippets after the domain.');
  const r = config.rules || {};
  const location = config.location?.trim();
  const rawPostcode = config.postcode?.trim().toUpperCase() || '';
  const compactPostcode = rawPostcode.replace(/\s+/g, '');
  const postcodeOutward = rawPostcode
    ? (rawPostcode.includes(' ')
      ? rawPostcode.split(/\s+/)[0]
      : compactPostcode.length > 3 ? compactPostcode.slice(0, compactPostcode.length - 3) : compactPostcode)
    : undefined;
  const values = {
    postcode: rawPostcode || undefined,
    postcodeOutward,
    location,
    locationId: Object.entries(locations).find(([k]) => k.toLowerCase() === location?.toLowerCase())?.[1],
    radius: r.distance?.max,
    minPrice: r.askingPrice?.min,
    maxPrice: r.askingPrice?.max,
    beds: r.beds?.min,
    minBeds: r.beds?.min,
    maxBeds: r.beds?.max,
    baths: r.baths?.min,
    maxBaths: r.baths?.max,
    propertyType: r.propertyType?.values?.[0],
    days: r.daysOnMarket?.max,
    keywords: config.keywords,
  };
  let variants = [values];
  if (!sample && pattern.includes('{beds}') && values.beds && values.maxBeds) {
    const count = Number(values.maxBeds) - Number(values.beds) + 1;
    if (!Number.isInteger(count) || count < 1 || count > 20) throw Error('Check the bedroom range (maximum 20 URLs).');
    variants = Array.from({ length: count }, (_, i) => ({ ...values, beds: Number(values.beds) + i }));
  }
  if (!sample && pattern.includes('{propertyType}') && r.propertyType?.values?.length)
    variants = variants.flatMap((v) => r.propertyType.values.map((propertyType) => ({ ...v, propertyType })));
  if (variants.length > 20) throw Error('Choose fewer combinations (maximum 20 URLs).');
  return variants.map((v) =>
    pattern.replace(/\{(\w+)\}/g, (_, key) => {
      if (!snippets.includes(key)) throw Error('Unknown snippet ' + key);
      const value = v[key] ?? (sample ? '2' : '');
      if (!String(value).trim() || /^\.{1,2}$/.test(value)) throw Error('Set ' + key + ' for ' + template.name);
      return encodeURIComponent(value);
    }),
  );
}

// Only recognise unambiguous field names or units. Leave unknown IDs untouched.
export function suggestSnippets(pattern) {
  const keys = {
    minprice: 'minPrice',
    maxprice: 'maxPrice',
    minbedrooms: 'minBeds',
    maxbedrooms: 'maxBeds',
    minbeds: 'minBeds',
    maxbeds: 'maxBeds',
    beds: 'beds',
    bathrooms: 'baths',
    radius: 'radius',
    maxdays: 'days',
  };
  return pattern
    .replace(/([?&])([a-z]+)=(\d+)(?=&|$)/gi, (part, sep, k) => {
      const key = keys[k.toLowerCase()];
      return key ? sep + k + '={' + key + '}' : part;
    })
    .replace(/\/(\d+)(?=-?bed(?:room)?s?\b)/gi, '/{beds}')
    .replace(/\/(\d+)(?=-?bath(?:room)?s?\b)/gi, '/{baths}');
}
