// Public standalone e-signature page (#/sign/:token). No login required; guarded by hashed token.
import { useEffect, useRef, useState } from 'react';
import { Button, Card, Field, Heading, Input, Notice, Segmented, Tag } from '../../components/ui.jsx';

export default function PublicSignPage({ token }) {
  const [info, setInfo] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [mode, setMode] = useState('typed');
  const [typedName, setTypedName] = useState('');
  const [consent, setConsent] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(null);
  const [hasInk, setHasInk] = useState(false);
  const canvasRef = useRef(null);
  const drawingRef = useRef(false);

  const encToken = encodeURIComponent(token || '');

  useEffect(() => {
    let active = true;
    setLoading(true);
    fetch(`/api/public/sign/${encToken}`)
      .then(async (res) => {
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(body.error || 'This signing link is invalid or expired.');
        return body;
      })
      .then((d) => {
        if (!active) return;
        setInfo(d);
        setTypedName(d.signer_name || '');
        if (d.status === 'signed') setDone({ status: 'signed', signed_at: d.signed_at, document_sha256: d.document_sha256 });
      })
      .catch((err) => { if (active) setError(err.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [encToken]);

  const point = (e) => {
    const c = canvasRef.current;
    const rect = c.getBoundingClientRect();
    return { x: ((e.clientX - rect.left) / rect.width) * c.width, y: ((e.clientY - rect.top) / rect.height) * c.height };
  };

  const startDraw = (e) => {
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx) return;
    drawingRef.current = true;
    const p = point(e);
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };

  const moveDraw = (e) => {
    if (!drawingRef.current) return;
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx) return;
    const p = point(e);
    ctx.lineWidth = 2.5;
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#11161C';
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
    setHasInk(true);
  };

  const endDraw = () => { drawingRef.current = false; };

  const clearCanvas = () => {
    const c = canvasRef.current;
    c?.getContext('2d')?.clearRect(0, 0, c.width, c.height);
    setHasInk(false);
  };

  const submit = async () => {
    setError('');
    setSubmitting(true);
    try {
      const payload = {
        consent,
        signature_type: mode,
        ...(mode === 'typed'
          ? { signature_text: typedName.trim() }
          : { signature_image_data: canvasRef.current?.toDataURL('image/png') || '' }),
      };
      const res = await fetch(`/api/public/sign/${encToken}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || 'Could not complete signature.');
      setDone(body);
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-paper px-4 py-10">
      <div className="mx-auto max-w-xl space-y-4">
        <div className="space-y-1">
          <p className="text-xs font-semibold uppercase tracking-wide text-brand">NectarOS e-signature</p>
          <Heading as="h1" size="page">{info?.title || 'Document signature'}</Heading>
        </div>

        {loading && <Card><p className="text-sm text-muted">Loading document…</p></Card>}
        {!loading && error && !info && <Notice>{error}</Notice>}

        {info && (
          <Card>
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3 text-sm">
                <div>
                  <p className="font-medium text-ink">{info.filename}</p>
                  <p className="text-xs text-muted">Requested for {info.signer_name} ({info.signer_email})</p>
                </div>
                <div className="flex items-center gap-2">
                  <Tag tone={done ? 'success' : 'check'}>{done ? 'Signed' : 'Awaiting signature'}</Tag>
                  <Button size="sm" href={`/api/public/sign/${encToken}/file`} target="_blank" rel="noreferrer">View document</Button>
                </div>
              </div>

              {info.message && <p className="whitespace-pre-wrap text-sm text-ink">{info.message}</p>}
              <p className="break-all text-xs text-muted">SHA-256: {info.document_sha256}</p>

              {done ? (
                <div className="space-y-3 rounded-xl border border-line bg-paper p-4">
                  <Heading as="h2" size="section">Signed and recorded</Heading>
                  <p className="text-sm text-muted">
                    Completed at {done.signed_at ? new Date(done.signed_at).toUTCString() : 'now'}. An Audit Certificate PDF has been saved with this document.
                  </p>
                  <Button href={`/api/public/sign/${encToken}/certificate`} target="_blank" rel="noreferrer">
                    Download audit certificate PDF
                  </Button>
                </div>
              ) : (
                <div className="space-y-4">
                  <Segmented
                    label="Signature method"
                    value={mode}
                    onChange={setMode}
                    options={[{ value: 'typed', label: 'Type signature' }, { value: 'drawn', label: 'Draw signature' }]}
                  />

                  {mode === 'typed' ? (
                    <Field label="Type your full name">
                      <Input value={typedName} onChange={(e) => setTypedName(e.target.value)} placeholder="Your full name" />
                      {typedName.trim() && (
                        <div className="mt-2 rounded-lg border border-line bg-surface px-4 py-3 font-display text-2xl italic text-ink">
                          {typedName.trim()}
                        </div>
                      )}
                    </Field>
                  ) : (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-sm font-medium text-ink">Draw your signature below</span>
                        <Button size="sm" onClick={clearCanvas}>Clear</Button>
                      </div>
                      <canvas
                        ref={canvasRef}
                        width={520}
                        height={160}
                        onPointerDown={startDraw}
                        onPointerMove={moveDraw}
                        onPointerUp={endDraw}
                        onPointerCancel={endDraw}
                        className="w-full touch-none rounded-lg border border-line bg-surface"
                      />
                    </div>
                  )}

                  <label className="flex items-start gap-2 text-sm text-ink">
                    <input
                      type="checkbox"
                      checked={consent}
                      onChange={(e) => setConsent(e.target.checked)}
                      className="mt-1 h-4 w-4 rounded-sm border-line"
                    />
                    <span>I confirm that I have reviewed this document and consent to sign it electronically.</span>
                  </label>

                  {error && <Notice>{error}</Notice>}

                  <Button
                    variant="primary"
                    disabled={submitting || !consent || (mode === 'typed' ? !typedName.trim() : !hasInk)}
                    onClick={submit}
                  >
                    {submitting ? 'Signing…' : 'Sign document'}
                  </Button>
                </div>
              )}
            </div>
          </Card>
        )}
      </div>
    </div>
  );
}
