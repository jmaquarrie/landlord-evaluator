import { useState } from 'react';
import {
  Button, Card, DataTable, EmptyState, FigureRow, Glyph, Heading, Notice,
  RecordTile, Segmented, Select, Stat, Tag, TextInput, Toggle,
} from '../../components/ui.jsx';
import { PageHeader } from '../components.jsx';

export default function UiGalleryPage() {
  const [view, setView] = useState('list');
  const [toggleOn, setToggleOn] = useState(true);
  const [sampleText, setSampleText] = useState('12 Sample Street');
  const [sampleSelect, setSampleSelect] = useState('let');

  return (
    <div className="space-y-4">
      <PageHeader
        title="UI component gallery"
        info="Live preview of NectarOS primitives, semantic tokens, and layout standards from docs/ui/BRAND-GUIDE.md."
      />

      <Card title="Buttons (soft & muted)" subtitle="Never use loud bright orange fills on buttons">
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="primary">Save changes</Button>
          <Button variant="solid">Confirm</Button>
          <Button variant="secondary">Archive</Button>
          <Button variant="danger">Delete</Button>
          <Button variant="secondary" disabled>Disabled</Button>
        </div>
      </Card>

      <Card title="Semantic status tokens" subtitle="WCAG AA (>= 4.5:1) verified in light and dark mode">
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <Tag tone="success" soft>Paid</Tag>
            <Tag tone="warning" soft>Due in 3 days</Tag>
            <Tag tone="danger" soft>Overdue</Tag>
            <Tag tone="info" soft>Scheduled</Tag>
            <Tag tone="neutral">Draft</Tag>
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            <Notice tone="success">Rent received and reconciled.</Notice>
            <Notice tone="warning">Gas safety certificate expires in 14 days.</Notice>
            <Notice tone="danger">Boiler inspection is overdue.</Notice>
            <Notice tone="info">Email scheduled for tomorrow at 9:00.</Notice>
          </div>
        </div>
      </Card>

      <Card title="Typography & figures" subtitle="Geist & Bricolage Grotesque · max weight 600">
        <div className="space-y-3">
          <FigureRow label="Headline figures">
            <Stat label="Available to deploy" value="£42,850" tone="neutral" />
            <Stat label="Net yield" value="8.4%" tone="success" />
            <Stat label="Arrears" value="£0" tone="neutral" />
          </FigureRow>
          <div className="divide-y divide-line border-t border-line pt-2">
            <div className="py-1.5"><Heading size="page">Page heading (16px)</Heading></div>
            <div className="py-1.5"><Heading size="section">Section heading</Heading></div>
            <div className="py-1.5"><p className="text-sm text-ink">Body copy (13.5px) — plain UK English, sentence case.</p></div>
            <div className="py-1.5"><p className="text-xs text-muted">Helper text &amp; labels (12px) · missing values use —</p></div>
          </div>
        </div>
      </Card>

      <Card title="Controls, icons & record tiles">
        <div className="grid gap-3 sm:grid-cols-2">
          <TextInput label="Property address" value={sampleText} onChange={setSampleText} />
          <Select
            label="Status"
            value={sampleSelect}
            onChange={setSampleSelect}
            options={[
              { value: 'let', label: 'Let' },
              { value: 'refurb', label: 'Refurbishment' },
              { value: 'empty', label: 'Empty' },
            ]}
          />
          <Segmented
            label="View switch"
            value={view}
            onChange={setView}
            options={[
              { value: 'list', label: 'List' },
              { value: 'table', label: 'Table' },
              { value: 'map', label: 'Map' },
            ]}
          />
          <div className="flex items-end pb-1">
            <Toggle label="Always notify me after the call" checked={toggleOn} onChange={setToggleOn} />
          </div>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-3 border-t border-line pt-3">
          {['portfolio', 'deals', 'projects', 'contacts', 'companies'].map((k) => (
            <span key={k} className="inline-flex items-center gap-1.5 text-xs text-ink">
              <RecordTile kind={k} />
              {k}
            </span>
          ))}
          <span className="inline-flex items-center gap-1.5 text-xs text-muted">
            <Glyph name="sparkle" className="text-brand" />
            AI attribution
          </span>
        </div>
      </Card>

      <Card title="Data table (right-click any header)" padded={false}>
        <DataTable label="Sample properties">
          <thead>
            <tr>
              <th>Property</th>
              <th>Status</th>
              <th className="text-right">Monthly rent</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td className="font-medium text-ink">12 Sample Street</td>
              <td><Tag tone="success">Let</Tag></td>
              <td className="text-right tabular-nums">£1,250.00</td>
            </tr>
            <tr>
              <td className="font-medium text-ink">4 Oak Close</td>
              <td><Tag tone="warning">Refurb</Tag></td>
              <td className="text-right tabular-nums">—</td>
            </tr>
          </tbody>
        </DataTable>
      </Card>

      <Card title="Empty state">
        <EmptyState
          title="Nothing queued"
          body="Scheduled emails, queued AI calls, and upcoming recipe steps will appear here."
          action={<Button>New item</Button>}
        />
      </Card>
    </div>
  );
}
