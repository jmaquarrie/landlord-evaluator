// Settings › Appearance: light or dark, colours, font, text size, menus and what is behind the page (F-362).
// Theme mode stays local. Other choices follow the account.
import { useEffect, useState } from 'react';
import {workspaceTools} from '../../lib/workspaceFocus.js';
import { Backdrop } from '../../components/BackgroundCanvas.jsx';
import { Button, Card, Chip, Field, Glyph, Segmented, Toggle, cx } from '../../components/ui.jsx';
import { ACCENTS, DEFAULT_APPEARANCE, FONTS, MENUS, MODES, PATTERNS, SCHEMES, TEXT_SIZES, applyAppearance, savedAppearance, schemeOf } from '../../lib/appearance.js';
import { ErrorNotice } from '../components.jsx';
import { useSession } from '../session.jsx';

function Swatches({ options, value, onChange, colour }) {
  return (
    <div className="flex flex-wrap gap-2">
      {options.map((o) => (
        <Chip key={o.id} active={value === o.id} onClick={() => onChange(o.id)}>
          <span className="h-3.5 w-3.5 rounded-full border border-ink/25" style={{ background: o[colour] }} aria-hidden="true" />
          {o.label}
        </Chip>
      ))}
    </div>
  );
}

/** Both colours of each scheme in one dot: menu on the left, key colour on the right. */
function Schemes({ look, onChange }) {
  const colour = (list, id, key) => list.find((o) => o.id === id)[key];
  return (
    <div className="flex flex-wrap gap-2">
      {SCHEMES.map(({ id, label, accent, menu }) => (
        <Chip key={id} active={schemeOf(look) === id} onClick={() => onChange({ accent, menu })}>
          <span className="h-3.5 w-3.5 rounded-full border border-ink/25" aria-hidden="true"
            style={{ background: `linear-gradient(90deg, ${colour(MENUS, menu, 'main')} 50%, ${colour(ACCENTS, accent, 'bright')} 50%)` }} />
          {label}
        </Chip>
      ))}
    </div>
  );
}

/** Each background as it looks now, in light or dark. */

function Patterns({ look, onChange, still }) {
  const chosen = look.background ? look.pattern : null;
  return (
    <div role="radiogroup" aria-label="Pattern" className="grid max-w-3xl grid-cols-2 gap-3 sm:grid-cols-3">
      {[{ id: null, label: 'None' }, ...PATTERNS.filter(p=>['streets','contours'].includes(p.id))].map(({ id, label }) => (
        <button key={label} type="button" role="radio" aria-checked={chosen === id} onClick={() => onChange(id ? { background: true, pattern: id } : { background: false })}
          className={cx('panel overflow-hidden text-left transition', chosen === id ? 'border-brand ring-2 ring-brand/30' : 'hover:border-brand/40')}>
          <span className="page-background relative block h-24 bg-paper" aria-hidden="true">
            {id && <Backdrop pattern={id} small still={still} className="absolute inset-0" />}
            <span className="panel absolute left-3 top-3 h-10 w-1/3" />
          </span>
          <span className="flex items-center gap-1.5 border-t border-line px-3 py-2 text-sm font-medium text-ink">
            <span className="min-w-0 flex-1">{label}</span>
            {chosen === id && <Glyph name="check" className="text-brand" />}
          </span>
        </button>
      ))}
    </div>
  );
}

export default function AppearanceSettings({ children }) {
  const session = useSession();
  const signedIn = session.status === 'ready';
  const [look, setLook] = useState(savedAppearance);
  const [error, setError] = useState(null);
  // The menu's dark mode button changes the look too.
  useEffect(() => {
    const sync = () => setLook(savedAppearance());
    window.addEventListener('nectar:appearance', sync);
    return () => window.removeEventListener('nectar:appearance', sync);
  }, []);

  const change = async (patch) => {
    const next = applyAppearance({ ...look, ...patch });
    setLook(next);
    setError(null);
    if (!signedIn || Object.keys(patch).every(key => key === 'mode')) return; // kept on this device until there is an account to save it to
    try {
      const shared = { ...next };
      delete shared.mode;
      await session.updatePreferences({ appearance: shared });
    } catch (e) {
      setError(e);
    }
  };
  const lessMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const standard = Object.keys(DEFAULT_APPEARANCE).every((k) => look[k] === DEFAULT_APPEARANCE[k]);

  return (
    <>
      <ErrorNotice error={error} />
      {signedIn && session.isOwner && <Card title="Workspace features">
        <p className="mb-3 text-sm text-muted">Choose which specialist tools appear in your menus. Saved links still work. Data automation and Tables stay available.</p>
        <div className="grid gap-3 sm:grid-cols-2">
          {Object.entries(workspaceTools).map(([id,label])=>{
            const tools=session.preferences?.workspaceTools || [];
            return <Toggle key={id} label={label} checked={tools.includes(id)} onChange={async enabled=>{
              setError(null);
              try{await session.updatePreferences({workspaceTools:enabled?[...tools,id]:tools.filter(k=>k!==id)});}
              catch(e){setError(e);}
            }}/>;
          })}
        </div>
      </Card>}
      <Card title="Colours and text" info="Only you see these. Green, amber and red keep their meaning everywhere, and chart colours don't follow your key colour. Printed pages are always light."
        actions={<Button disabled={standard} onClick={() => change(DEFAULT_APPEARANCE)}>Reset to default</Button>}>
        <div className="space-y-3 sm:space-y-4">
          <Field label="Light or dark on this device"><Segmented value={look.mode} onChange={(mode) => change({ mode })} options={MODES.map((m) => ({ value: m.id, label: m.label }))} /></Field>
          <Field label="Colour scheme" hint="Sets the key and menu colours together. You can still change either one below."><Schemes look={look} onChange={change} /></Field>
          <Field label="Key colour"><Swatches options={ACCENTS} value={look.accent} onChange={(accent) => change({ accent })} colour="bright" /></Field>
          <Field label="Menu colour"><Swatches options={MENUS} value={look.menu} onChange={(menu) => change({ menu })} colour="main" /></Field>
          <Field label="Font">
            <div className="flex flex-wrap gap-2">
              {FONTS.map((f) => <Chip key={f.id} active={look.font === f.id} onClick={() => change({ font: f.id })}><span style={{ fontFamily: f.body }}>{f.label}</span></Chip>)}
            </div>
          </Field>
          <Field label="Text size"><Segmented value={look.text} onChange={(text) => change({ text })} options={TEXT_SIZES.map((t) => ({ value: t.id, label: t.label }))} /></Field>
<Field label="Today wallpaper" hint="Only shown on Today.">
            <Patterns look={look} onChange={change} still={lessMotion && !look.motion} />
          </Field>
          {look.background && lessMotion && PATTERNS.find((p) => p.id === look.pattern).fps > 0 && (
            <Toggle label="Let it move on this device" hint="Your device is set to reduce motion, so contours stay still until you turn this on."
              checked={look.motion} onChange={(motion) => change({ motion })} />
          )}
        </div>
      </Card>
      <div className="hidden lg:block">
        <Card title="Side menu" info="Choose which pages show in the menu on a computer, and their order.">
          <Button onClick={() => window.dispatchEvent(new Event('nectar:edit-menu'))}>Edit menu</Button>
        </Card>
      </div>
      {children}
    </>
  );
}
