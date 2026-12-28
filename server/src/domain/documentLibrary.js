import { scopeCondition } from './access.js';
import { badRequest } from './errors.js';
import { resource } from './records.js';
import { RECORD_TYPE_PATHS } from './resources.js';

// Only SQL expressions from this module and registered record types enter the query.
// Apply the same record scopes as the file endpoint before ranking or counting files.
const names = {
  deal: "data->>'address'",
  viewing: 'title',
  loan: 'lender',
  insurance: 'insurer',
  ledger: 'coalesce(description,category)',
  compliance: "replace(rule_key,'_',' ')",
  tenancy: "'Tenancy from '||start_on",
  service_charge: "'Service charge · '||charged_by",
};

export async function documentLibrary(db, access, { type = '', q = '', offset = 0 } = {}) {
  if (type && !['statement', 'email', 'capture', 'chat', 'sales_invoice'].includes(type) && !Object.hasOwn(RECORD_TYPE_PATHS, type))
    throw badRequest('Choose a valid record type.');
  const start = Number(offset);
  if (!Number.isSafeInteger(start) || start < 0 || (!type && start)) throw badRequest('Choose a valid starting row.');
  const args = [String(q).trim().toLowerCase().slice(0, 200), start, type ? 50 : 5, type || null, access.isOwner];
  const param = (x) => '$' + args.push(x);
  const select = Object.entries(RECORD_TYPE_PATHS)
    .filter(([kind]) => !type || type === kind)
    .map(([kind, path]) => {
      const r = resource(path);
      const visible = scopeCondition(r, access, param);
      return `SELECT '${kind}' AS kind,id,${names[kind] || 'name'} AS label,
       ${kind === 'task' ? 'project_id' : 'NULL::text'} AS project_id
      FROM ${r.table} WHERE ${visible || 'true'}`;
    });
  if (!type || type === 'statement') {
    select.push(
      "SELECT 'statement' AS kind,id,'Agent statement · '||received_on AS label,NULL::text AS project_id FROM statements WHERE $5::boolean",
    );
  }
  if (!type || type === 'email') {
    select.push("SELECT 'email' AS kind,id,'Email · '||coalesce(subject,from_address) AS label,NULL::text AS project_id FROM emails WHERE $5::boolean");
  }
  if (!type || type === 'capture') {
    select.push("SELECT 'capture' AS kind,id,'Scan to check' AS label,NULL::text AS project_id FROM captures WHERE $5::boolean");
  }
  if (!type || type === 'sales_invoice') {
    select.push("SELECT 'sales_invoice' AS kind,id,'Invoice '||coalesce(number,'')||' · '||to_name AS label,NULL::text AS project_id FROM sales_invoices WHERE $5::boolean");
  }
  if (!type || type === 'chat') {
    select.push("SELECT 'chat' AS kind,id,'Ask · '||title AS label,NULL::text AS project_id FROM chat_conversations WHERE $5::boolean");
  }
  const { rows } = await db.query(
    `
    WITH records AS (${select.join(' UNION ALL ')}), ranked AS (
      SELECT a.id,a.record_type,a.record_id,a.filename,a.mime,a.created_at,a.text_status,a.tags,a.storage,a.link_url,
        CASE WHEN a.storage='gdrive-link' AND a.mime LIKE 'application/vnd.google-apps.%' THEN a.drive_file_id END AS google_id,
        r.label,r.project_id, count(*) OVER (PARTITION BY a.record_type)::int AS total,
        row_number() OVER (PARTITION BY a.record_type ORDER BY a.created_at DESC,a.id DESC) AS position
      FROM attachments a LEFT JOIN records r ON r.id=a.record_id AND r.kind=a.record_type
      WHERE ($5::boolean OR r.id IS NOT NULL) AND ($4::text IS NULL OR a.record_type=$4)
        AND ($1='' OR strpos(lower(concat_ws(' ',a.filename,r.label,array_to_string(a.tags,' '))),$1)>0)
    )
    SELECT * FROM ranked WHERE position > $2 AND position <= $2::bigint+$3::int
    ORDER BY record_type,position`,
    args,
  );
  return rows;
}
