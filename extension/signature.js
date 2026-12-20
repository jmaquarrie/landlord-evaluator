// Reads contact and company details from an email's text: the sender's signature (phones, job
// title, company, website, address, LinkedIn) and a company name guessed from the domain. Pure
// functions, no Chrome APIs, so they are tested with vitest (extension/test/signature.test.js).

const POSTCODE = /\b[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}\b/i;
const PHONE = /(?:\+44\s?\(?0?\)?\s?|\(?0)\d[\d\s().-]{7,14}\d/g;
const URL_RE = /\b(?:https?:\/\/)?(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:co\.uk|org\.uk|uk|com|net|org|io|co|estate|properties|property|homes|london)\b(?:\/[^\s<>()]*)?/gi;
const SIGN_OFF = /^(kind(est)?\s+regards|best\s+regards|warm\s+regards|regards|best\s+wishes|best|many\s+thanks|thanks(\s+again)?|thank\s+you|cheers|sincerely|yours\s+(sincerely|faithfully)|all\s+the\s+best|speak\s+soon)\b[\s,.!]*$/i;
const QUOTE_START = /^(on\s.{4,200}\swrote:?|-{2,}\s*original message\s*-{2,}|from:\s.+|sent from my\s.+|_{5,})$/i;
const TITLE_WORDS = /\b(manager|director|negotiator|agent|partner|surveyor|broker|consultant|officer|assistant|head|founder|owner|lettings|sales|property|coordinator|co-ordinator|executive|advis[oe]r|solicitor|conveyancer|paralegal|accountant|ceo|cfo|coo|md|valuer|administrator|associate|principal|engineer|builder|contractor|developer|investor|lender|underwriter|specialist|lead|team)\b/i;
const COMPANY_WORDS = /\b(ltd|limited|llp|plc|group|estate agents?|estates|lettings|letting agents?|properties|property|homes|solicitors|surveyors|mortgages|finance|capital|holdings|partners|& co|and co|associates|developments|construction|builders|services)\b\.?/i;
const LEGAL_NOTICE = /(confidential|intended recipient|registered (in|office)|company (no|number|reg)|vat (no|reg)|authori[sz]ed and regulated|disclaimer|virus|privileged|please consider the environment|think before you print)/i;

const clean = (s) => String(s ?? '').replace(/[\u00a0\u200b]/g, ' ').replace(/[ \t]+/g, ' ').trim();

/** The newest part of a message: drops the quoted earlier messages below "On ... wrote:". */
export function newestPart(text) {
  const out = [];
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = clean(raw);
    if (line.startsWith('>')) break;
    if (QUOTE_START.test(line) && out.length) break;
    out.push(line);
  }
  return out;
}

/** The lines most likely to be the signature: after the last sign-off, else the last few lines. */
export function signatureLines(text) {
  const lines = newestPart(text);
  let end = lines.length;
  // Legal small print usually follows the signature: stop there.
  for (let i = 0; i < lines.length; i += 1) if (i > 2 && LEGAL_NOTICE.test(lines[i])) { end = i; break; }
  const body = lines.slice(0, end);
  let start = -1;
  for (let i = body.length - 1; i >= 0; i -= 1) {
    if (SIGN_OFF.test(body[i]) || body[i] === '--' || body[i] === '-- ') { start = i + 1; break; }
  }
  const sig = start >= 0 ? body.slice(start) : body.slice(-10);
  return sig.filter(Boolean).slice(0, 15);
}

/** "+44 (0)7700 900123" -> "07700 900123"; anything that isn't a UK-length number -> null. */
export function tidyPhone(raw) {
  let digits = String(raw || '').replace(/\(0\)/, '').replace(/[^\d+]/g, '');
  if (digits.startsWith('+44')) digits = `0${digits.slice(3)}`;
  else if (digits.startsWith('44') && digits.length === 12) digits = `0${digits.slice(2)}`;
  if (!/^0\d{9,10}$/.test(digits)) return null;
  if (/^07/.test(digits)) return `${digits.slice(0, 5)} ${digits.slice(5)}`;
  if (/^02/.test(digits)) return `${digits.slice(0, 3)} ${digits.slice(3, 7)} ${digits.slice(7)}`;
  if (/^01\d1|^011/.test(digits)) return `${digits.slice(0, 4)} ${digits.slice(4, 7)} ${digits.slice(7)}`;
  return `${digits.slice(0, 5)} ${digits.slice(5)}`;
}

/** "acme-lettings.co.uk" -> "Acme Lettings" */
export function companyFromDomain(domain) {
  const host = String(domain || '').toLowerCase().replace(/^www\./, '');
  const parts = host.split('.');
  const second = new Set(['co', 'org', 'ac', 'gov', 'ltd', 'plc', 'me', 'net']);
  let core = parts.length > 2 && second.has(parts[parts.length - 2]) ? parts[parts.length - 3] : parts[parts.length - 2] || parts[0] || '';
  if (parts.length > 2 && ['mail', 'email', 'post'].includes(core)) core = parts[0];
  return core.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()).trim();
}

/** "Jane Smith | Acme Lettings" or "Jane at Acme" -> { name: "Jane Smith", company: "Acme Lettings" } */
export function splitDisplayName(display) {
  const s = clean(display).replace(/^"|"$/g, '');
  const m = s.match(/^(.+?)\s*(?:\||–|—|-|@|\bat\b|\bfrom\b|,)\s*(.+)$/i);
  if (m && m[1].split(' ').length <= 4 && m[2].length > 1) return { name: m[1].trim(), company: m[2].trim() };
  return { name: s, company: '' };
}

/**
 * Everything worth capturing about one sender.
 * @param {{name?: string, email: string, bodyText?: string}} sender
 * @param {{freeDomains?: string[]}} [opts]
 */
export function readContact({ name = '', email = '', bodyText = '' }, { freeDomains = [] } = {}) {
  const domain = String(email).toLowerCase().split('@')[1] || '';
  const free = !domain || freeDomains.some((f) => domain === f || domain.endsWith(`.${f}`));
  const split = splitDisplayName(name);
  const personName = split.name && split.name.toLowerCase() !== String(email).toLowerCase() ? split.name : '';
  const sig = signatureLines(bodyText);
  const text = sig.join('\n');

  // Phones: labelled mobile/office where the signature says so, else 07 = mobile.
  const phones = [];
  for (const line of sig) {
    for (const m of line.matchAll(PHONE)) {
      const p = tidyPhone(m[0]);
      if (!p || phones.some((x) => x.number === p)) continue;
      const label = line.slice(0, m.index).toLowerCase();
      const kind = /\b(m|mob|mobile|cell)\b/.test(label) ? 'mobile' : /\b(t|tel|telephone|office|o|dd|direct|switchboard|p|phone)\b/.test(label) ? 'office' : (/^07/.test(p) ? 'mobile' : 'office');
      phones.push({ number: p, kind });
    }
  }
  const mobile = phones.find((p) => p.kind === 'mobile')?.number || '';
  const office = phones.find((p) => p.kind === 'office')?.number || '';

  const urls = [...text.matchAll(URL_RE)].map((m) => m[0].replace(/[.,;]+$/, ''));
  const linkedin = urls.find((u) => /linkedin\.com\/in\//i.test(u)) || '';
  const sites = urls.filter((u) => !/linkedin|facebook|twitter|x\.com|instagram|rightmove|zoopla|onthemarket|google|apple\.com|microsoft/i.test(u) && !/@/.test(u));
  const website = sites.find((u) => domain && u.toLowerCase().includes(domain)) || sites[0] || '';

  // Name line: the sender's name as it appears in the signature, then the lines under it.
  const first = personName.split(' ')[0]?.toLowerCase() || '';
  const nameIdx = first ? sig.findIndex((l) => l.toLowerCase().startsWith(first) && l.length < 60) : -1;
  const isContactLine = (l) => PHONE.test(l) || URL_RE.test(l) || /@/.test(l) || POSTCODE.test(l);
  const plain = (l) => { PHONE.lastIndex = 0; URL_RE.lastIndex = 0; const r = !isContactLine(l); PHONE.lastIndex = 0; URL_RE.lastIndex = 0; return r; };

  let jobTitle = '';
  const after = nameIdx >= 0 ? sig.slice(nameIdx + 1, nameIdx + 4) : sig.slice(0, 5);
  for (const l of after) {
    const piece = l.split(/\s*[|•·]\s*/)[0];
    if (plain(l) && TITLE_WORDS.test(piece) && piece.length <= 60 && !COMPANY_WORDS.test(piece.replace(/\b(lettings|sales|property)\b/gi, ''))) { jobTitle = piece; break; }
  }
  if (!jobTitle && nameIdx >= 0) {
    const pieces = sig[nameIdx].split(/\s*[|•·,–—-]\s*/).slice(1);
    jobTitle = pieces.find((p) => TITLE_WORDS.test(p) && p.length <= 60) || '';
  }

  let company = '';
  if (!free) {
    company = sig.flatMap((l) => l.split(/\s*[|•·]\s*/)).find((l) => plain(l) && COMPANY_WORDS.test(l) && l !== jobTitle && l.length <= 70 && !/^(role|tel|mob)/i.test(l)) || '';
    if (!company && split.company && !/@/.test(split.company)) company = split.company;
    if (!company) company = companyFromDomain(domain);
  }

  // Address: the line with a postcode, plus up to two short lines above it that aren't the name,
  // title, company or a phone/web line.
  let address = '';
  const pcIdx = sig.findIndex((l) => POSTCODE.test(l) && !/@/.test(l));
  if (pcIdx >= 0) {
    const parts = [sig[pcIdx]];
    for (let i = pcIdx - 1; i >= Math.max(0, pcIdx - 2); i -= 1) {
      const l = sig[i];
      if (!plain(l) || i <= nameIdx || l === jobTitle || l === company || TITLE_WORDS.test(l) || l.length > 60) break;
      parts.unshift(l);
    }
    address = parts.join(', ').replace(/\s*,\s*,/g, ',').replace(/\s{2,}/g, ' ');
  }

  return {
    name: personName,
    email: String(email).toLowerCase(),
    phone: mobile || office || '',
    otherPhone: mobile && office ? office : '',
    jobTitle,
    linkedin,
    freeDomain: free,
    company: free ? null : {
      name: company,
      website: website ? (/^https?:\/\//i.test(website) ? website : `https://${website.replace(/^www\./i, 'www.')}`) : (domain ? `https://${domain}` : ''),
      phone: office,
      address,
    },
  };
}
