// Tenants directory grouped by Entity > Property > Tenants (F-891).
import { useMemo, useState } from 'react';
import { Card, Chip, EmptyState, Heading, Tag, TextInput } from '../../components/ui.jsx';
import { api, useLoad } from '../api.js';
import { ErrorNotice, PageHeader, RequireServer, SkeletonCards } from '../components.jsx';
import { money } from '../fields.js';
import { useSession } from '../session.jsx';

const shortDate = (iso) => (iso ? new Date(`${String(iso).slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '');

const STATUS_TONE = { current: 'success', periodic: 'success', upcoming: 'info', ended: 'neutral' };

function TenantsBody() {
  const session = useSession();
  const [query, setQuery] = useState('');
  const [showEnded, setShowEnded] = useState(false);

  const entities = useLoad(() => api.get('/api/entities'), 'tenants-entities', { remember: true });
  const properties = useLoad(() => api.get('/api/properties'), 'tenants-properties', { remember: true });
  const tenancies = useLoad(() => api.get('/api/tenancies'), 'tenants-tenancies', { remember: true });

  const grouped = useMemo(() => {
    const ents = entities.data?.items || entities.data || [];
    const props = properties.data?.items || properties.data || [];
    const tens = tenancies.data?.items || tenancies.data || [];
    const q = query.trim().toLowerCase();

    const entityMap = new Map(ents.map((e) => [e.id, e]));
    const propMap = new Map(props.map((p) => [p.id, p]));
    const byEntity = new Map();

    for (const t of tens) {
      if (!showEnded && t.status === 'ended') continue;
      const prop = propMap.get(t.property_id);
      if (!prop) continue;
      if (session.entity && prop.entity_id !== session.entity.id) continue;
      const ent = entityMap.get(prop.entity_id) || { id: prop.entity_id || 'unassigned', name: 'Unassigned entity' };
      const tenantName = t.tenant_name || t.name || 'Unnamed tenant';
      if (q && ![tenantName, prop.name, prop.address, prop.postcode, ent.name, t.tenant_email, t.tenant_phone].some((v) => String(v || '').toLowerCase().includes(q))) {
        continue;
      }
      if (!byEntity.has(ent.id)) byEntity.set(ent.id, { entity: ent, properties: new Map() });
      const entBucket = byEntity.get(ent.id);
      if (!entBucket.properties.has(prop.id)) entBucket.properties.set(prop.id, { property: prop, tenancies: [] });
      entBucket.properties.get(prop.id).tenancies.push(t);
    }

    return [...byEntity.values()]
      .sort((a, b) => String(a.entity.name || '').localeCompare(String(b.entity.name || '')))
      .map((eb) => ({
        entity: eb.entity,
        properties: [...eb.properties.values()].sort((a, b) => String(a.property.name || '').localeCompare(String(b.property.name || ''))),
      }));
  }, [entities.data, properties.data, tenancies.data, query, showEnded, session.entity]);

  const loading = (entities.loading && !entities.data) || (properties.loading && !properties.data) || (tenancies.loading && !tenancies.data);
  const error = entities.error || properties.error || tenancies.error;
  const totalTenants = grouped.reduce((sum, e) => sum + e.properties.reduce((ps, p) => ps + p.tenancies.length, 0), 0);

  return (
    <div className="space-y-3 sm:space-y-4">
      <PageHeader
        title="Tenants"
        subtitle={`${totalTenants} ${totalTenants === 1 ? 'tenancy' : 'tenancies'} grouped by entity and property`}
        refresh={{ busy: loading, onClick: () => { entities.reload(); properties.reload(); tenancies.reload(); } }}
      />
      <ErrorNotice error={error} onRetry={() => { entities.reload(); properties.reload(); tenancies.reload(); }} />
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-[200px] flex-1 sm:max-w-xs">
          <TextInput label="Search tenants" hideLabel placeholder="Search tenant, property or entity…" value={query} onChange={setQuery} />
        </div>
        <Chip active={!showEnded} onClick={() => setShowEnded(false)}>Active</Chip>
        <Chip active={showEnded} onClick={() => setShowEnded(true)}>Include ended</Chip>
      </div>

      {loading ? <SkeletonCards count={3} /> : grouped.length === 0 ? (
        <EmptyState
          title="No tenants found"
          hint={query ? 'Try a different search term.' : 'Add a tenancy on a property to see tenants listed here.'}
        />
      ) : (
        <div className="space-y-4">
          {grouped.map(({ entity, properties: entProps }) => (
            <Card key={entity.id} title={entity.name || 'Unnamed entity'}>
              <div className="space-y-3">
                {entProps.map(({ property, tenancies: propTens }) => (
                  <div key={property.id} className="rounded-lg border border-line bg-paper/40 p-3">
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                      <a href={`#/property/${encodeURIComponent(property.id)}/overview`} className="font-medium text-sm text-ink hover:text-brand hover:underline">
                        {property.name || property.address || 'Unnamed property'}
                      </a>
                      {property.postcode && <span className="text-xs text-muted">{property.postcode}</span>}
                    </div>
                    <ul className="divide-y divide-line">
                      {propTens.map((t) => (
                        <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 py-2 first:pt-0 last:pb-0 text-sm">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              {t.contact_id ? (
                                <a href={`#/contact/${encodeURIComponent(t.contact_id)}`} className="font-medium text-ink hover:text-brand hover:underline">
                                  {t.tenant_name || t.name || 'Unnamed tenant'}
                                </a>
                              ) : (
                                <span className="font-medium text-ink">{t.tenant_name || t.name || 'Unnamed tenant'}</span>
                              )}
                              <Tag tone={STATUS_TONE[t.status] || 'neutral'}>{t.status || 'current'}</Tag>
                            </div>
                            <div className="mt-0.5 text-xs text-muted">
                              {[
                                t.rent ? `${money(t.rent)}/${t.rent_frequency || 'month'}` : null,
                                t.start_on ? `From ${shortDate(t.start_on)}` : null,
                                t.ended_on ? `Ended ${shortDate(t.ended_on)}` : null,
                              ].filter(Boolean).join(' · ')}
                            </div>
                          </div>
                          <a href={`#/property/${encodeURIComponent(property.id)}/overview`} className="text-xs text-brand hover:underline">
                            Open property
                          </a>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

export default function TenantsPage() {
  return (
    <RequireServer title="Tenants">
      <TenantsBody />
    </RequireServer>
  );
}
