// The app's own pop-ups: confirmDialog() asks yes or no, promptDialog() asks for one value,
// noticeDialog() says something went wrong. useConfirm is the hook form of the first.
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button, Heading, Field, Input, Select } from '../components/ui.jsx';
import { useDialogFocus } from '../lib/dialogFocus.js';

const ConfirmContext = createContext(null);
let imperativeHandler = null;

function normalizeOptions(opts) {
  if (typeof opts === 'string') return { message: opts };
  return opts || {};
}

export function confirmDialog(options) {
  const opts = normalizeOptions(options);
  if (imperativeHandler) return imperativeHandler(opts);
  return Promise.resolve(window.confirm(opts.message || opts.title || 'Are you sure?'));
}

/**
 * Ask for one value. Resolves to the trimmed text, or null when cancelled.
 * `validate` returns a message to show, or nothing when the value is fine. `optional` allows blank.
 */
export function promptDialog({ title, label, value = '', type = 'text', hint, message, confirmLabel = 'Save', optional = false, validate, choices }) {
  if (!imperativeHandler) return Promise.resolve(window.prompt(label || title, value));
  return imperativeHandler({ title, message, confirmLabel, danger: false, input: { label: label || title, value, type, hint, optional, validate, choices } });
}

/** Tell the owner something, with one button to close it. */
export function noticeDialog({ title, message }) {
  if (!imperativeHandler) return Promise.resolve(window.alert(message || title));
  return imperativeHandler({ title, message, confirmLabel: 'OK', cancelLabel: null, danger: false });
}

/** What stops this answer being accepted, in words, or null. */
export function promptProblem(input, answer) {
  if (!answer) return input.optional ? null : `Enter ${input.type === 'date' ? 'a date' : 'a value'} first.`;
  if (input.type === 'date' && !/^\d{4}-\d{2}-\d{2}$/.test(answer)) return 'Enter a full date.';
  return input.validate?.(answer) || null;
}

export function ConfirmProvider({ children }) {
  const [queue, setQueue] = useState([]);
  const dialogRef = useRef(null);
  const [answer, setAnswer] = useState('');
  const [choice, setChoice] = useState('');
  const [problem, setProblem] = useState(null);
  const current = queue[0] || null;

  const openConfirm = useCallback((options) => {
    const opts = normalizeOptions(options);
    return new Promise((resolve) => {
      setQueue((q) => [
        ...q,
        {
          title: opts.title ?? 'Confirm',
          message: opts.message ?? '',
          confirmLabel: opts.confirmLabel ?? 'Delete',
          cancelLabel: opts.cancelLabel === undefined ? 'Cancel' : opts.cancelLabel,
          danger: opts.danger ?? true,
          input: opts.input ?? null,
          mustAnswer: opts.mustAnswer ?? false, // a click beside it is not an answer
          resolve,
        },
      ]);
    });
  }, []);

  useEffect(() => {
    imperativeHandler = openConfirm;
    return () => {
      if (imperativeHandler === openConfirm) imperativeHandler = null;
    };
  }, [openConfirm]);

  const finish = useCallback((result) => {
    setQueue((q) => {
      const [head, ...rest] = q;
      if (head) head.resolve(result);
      return rest;
    });
  }, []);

  const dismiss = useCallback(() => finish(current?.input ? null : false), [current, finish]);
  const accept = () => {
    if (!current.input) return finish(true);
    const hasChoices = Array.isArray(current.input.choices) && current.input.choices.length > 0;
    const text = hasChoices ? (choice === '__other__' ? answer.trim() : choice.trim()) : answer.trim();
    const wrong = promptProblem(current.input, text);
    if (wrong) return setProblem(wrong);
    return finish(text);
  };

  useDialogFocus(dialogRef, Boolean(current));
  useEffect(() => {
    if (!current) return undefined;
    const initial = current.input?.value ?? '';
    const choices = current.input?.choices;
    if (Array.isArray(choices) && choices.length > 0) {
      if (!initial) { setChoice(''); setAnswer(''); }
      else if (choices.includes(initial)) { setChoice(initial); setAnswer(''); }
      else { setChoice('__other__'); setAnswer(initial); }
    } else {
      setChoice('');
      setAnswer(initial);
    }
    setProblem(null);
    dialogRef.current?.querySelector(current.input ? '[data-prompt-input]' : '[data-confirm-cancel]')?.focus();
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation?.();
        dismiss();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [current, dismiss]);

  return (
    <ConfirmContext.Provider value={openConfirm}>
      {children}
      {/* In the body and above every other popup, so a question asked from a popup is never behind it. */}
      {current && createPortal(
        <div
          className="anim-fade fixed inset-0 z-[120] flex items-end justify-center overflow-y-auto bg-scrim/45 p-0 backdrop-blur-[1px] sm:items-center sm:p-4"
          onMouseDown={() => { if (!current.mustAnswer) dismiss(); }}
        >
          <div
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-label={current.title}
            className="panel-pop modal-panel-enter w-full overflow-hidden rounded-t-2xl sm:max-w-md sm:rounded-xl"
            onMouseDown={(e) => e.stopPropagation()}
          >
            {/* The question, what it means, and two buttons. Cancel closes it, so there is no cross as well. */}
            <Heading as="h2" size="title" className="px-4 pt-4">{current.title}</Heading>
            {current.message && (
              <div className="px-4 pt-1.5 text-sm leading-snug text-muted whitespace-pre-line">
                {current.message}
              </div>
            )}
            {current.input && (
              <form id="prompt-form" noValidate className="space-y-3 px-4 pt-3" onSubmit={(e) => { e.preventDefault(); accept(); }}>
                {Array.isArray(current.input.choices) && current.input.choices.length > 0 ? (
                  <>
                    <Select
                      label={current.input.label}
                      hint={current.input.hint}
                      value={choice}
                      onChange={(v) => { setChoice(v); setProblem(null); }}
                      options={[
                        { value: '', label: 'Select a reason…' },
                        ...current.input.choices.map((opt) => ({ value: opt, label: opt })),
                        { value: '__other__', label: 'Other (type your own)' },
                      ]}
                    />
                    {choice === '__other__' && (
                      <Field label="Custom reason">
                        {(id) => (
                          <Input id={id} autoFocus type={current.input.type} value={answer} placeholder="Type your reason…" className="w-full"
                            aria-invalid={!!problem} aria-describedby={problem ? 'prompt-problem' : undefined}
                            onChange={(e) => { setAnswer(e.target.value); setProblem(null); }} />
                        )}
                      </Field>
                    )}
                  </>
                ) : (
                  <Field label={current.input.label} hint={current.input.hint}>
                    {(id) => (
                      <Input id={id} data-prompt-input type={current.input.type} value={answer} className="w-full"
                        aria-invalid={!!problem} aria-describedby={problem ? 'prompt-problem' : undefined}
                        onChange={(e) => { setAnswer(e.target.value); setProblem(null); }} />
                    )}
                  </Field>
                )}
                {problem && <p id="prompt-problem" role="alert" className="mt-1.5 text-xs text-rose-700">{problem}</p>}
              </form>
            )}
            <footer className="mt-4 flex flex-wrap items-center justify-end gap-2 border-t border-line bg-paper/50 px-4 py-2.5 pb-safe sm:py-2.5">
              {current.cancelLabel && <Button data-confirm-cancel onClick={() => dismiss()}>
                {current.cancelLabel}
              </Button>}
              <Button
                variant={current.danger ? 'dangerSolid' : 'primary'}
                data-confirm-cancel={current.cancelLabel ? undefined : ''}
                onClick={accept}
              >
                {current.confirmLabel}
              </Button>
            </footer>
          </div>
        </div>,
        document.body,
      )}
    </ConfirmContext.Provider>
  );
}

export function useConfirm() {
  const ctx = useContext(ConfirmContext);
  return ctx || confirmDialog;
}
