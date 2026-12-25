// On-site voice-to-notes structuring endpoint.
import { chatJson } from '../domain/ai.js';
import { badRequest } from '../domain/errors.js';
import { resolveAiForFunction } from '../domain/hermes.js';
import { actorOf } from './records.js';

function heuristicStructure(transcript) {
  const clean = String(transcript || '').trim();
  const sentences = clean.split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter(Boolean);
  const repairs = [];
  const tasks = [];
  for (const s of sentences) {
    if (/\b(leak|damp|crack|broken|boiler|roof|window|door|mould|mold|plaster|gutter|electr|plumb|repair|fix|replace)\b/i.test(s)) {
      repairs.push(s.slice(0, 180));
    }
    if (/\b(need to|must|should|call|email|send|book|check|quote|ask|chase|follow up|schedule)\b/i.test(s)) {
      tasks.push(s.slice(0, 180));
    }
  }
  return {
    summary: sentences[0]?.slice(0, 240) || clean.slice(0, 240),
    notes: clean,
    repairs: repairs.slice(0, 10),
    tasks: tasks.slice(0, 10),
    via: 'rules',
  };
}

export default async function voiceRoutes(app, { db, env = process.env, fetchImpl = fetch }) {
  app.post('/api/voice/structure', async (req) => {
    const transcript = String(req.body?.transcript || '').trim().slice(0, 12000);
    if (!transcript) throw badRequest('Speak or type a note first.');
    const contextType = String(req.body?.contextType || 'note').slice(0, 40);
    const contextLabel = String(req.body?.contextLabel || '').slice(0, 160);

    const ai = await resolveAiForFunction(db, 'email_draft', { env }).catch(() => null);
    if (!ai?.url || !ai?.model) return heuristicStructure(transcript);

    try {
      const out = await chatJson({
        db,
        ai,
        fetchImpl,
        actor: actorOf(req),
        job: 'voice_structure',
        maxTokens: 700,
        system: 'Organise a dictated property note in UK English. Return ONLY JSON: {"summary": string, "notes": string, "repairs": string[], "tasks": string[]}. Keep facts faithful to what was said; do not invent costs or promises.',
        user: [contextLabel && `Context (${contextType}): ${contextLabel}`, `Transcript:\n${transcript}`].filter(Boolean).join('\n\n'),
      });
      return {
        summary: String(out?.summary || transcript.slice(0, 240)).slice(0, 600),
        notes: String(out?.notes || transcript).slice(0, 6000),
        repairs: Array.isArray(out?.repairs) ? out.repairs.map((x) => String(x).slice(0, 180)).filter(Boolean).slice(0, 12) : [],
        tasks: Array.isArray(out?.tasks) ? out.tasks.map((x) => String(x).slice(0, 180)).filter(Boolean).slice(0, 12) : [],
        via: 'ai',
      };
    } catch {
      return heuristicStructure(transcript);
    }
  });
}
