import { expect, it, vi } from 'vitest';
import { speechQueue } from './localVoice.js';

vi.mock('../state/sync.js', () => ({ getServerConfig: () => ({ url: '' }), apiBase: () => '' }));

it('prepares just one sentence ahead and cancels pending audio on interruption', async () => {
  const ctrl = new AbortController();
  const sent = [], playing = [];
  vi.stubGlobal('fetch', async (_, {body}) => {
    sent.push(JSON.parse(body));
    return new Response('sample');
  });
  const context = {
    state: 'running', decodeAudioData: async () => ({}),
    createAnalyser: () => ({ connect() {}, disconnect() {} }),
    createBufferSource: () => ({
      connect(node) { return node; }, disconnect() {},
      start() { playing.push(this); }, stop() { this.onended(); },
    }),
  };
  try {
    const queue = speechQueue(context, ctrl.signal, null, 'bm_lewis', () => {});
    for (const sentence of ['First.', 'Next.', 'Last.']) queue.add(sentence);
    await vi.waitFor(() => expect(playing).toHaveLength(1));
    expect(sent.map(s => s.text)).toEqual(['First.', 'Next.']);
    expect(sent.every(s => s.voice === 'bm_lewis')).toBe(true);
    playing[0].onended();
    await vi.waitFor(() => expect(playing).toHaveLength(2));
    expect(sent).toHaveLength(3);
    ctrl.abort();
    await queue.finish();
    expect(playing).toHaveLength(2);
  } finally { vi.unstubAllGlobals(); }
});
