import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { callGeminiGenerateContent } from '../_shared/gemini.ts';
import { getLearnerContext, type ContextCandidate } from '../_shared/learnerContext.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const SYSTEM_INSTRUCTION =
  "You help a learner notice how their thinking connects over time. You are given NEW items from today's note and OLD items from earlier notes. Return a connection only when it is clearly meaningful. For 'changed_mind', the two statements must not be able to be true together as stated; differences in detail, scope, wording or confidence are NOT contradictions. For 'possibly_resolved', the new item must plausibly answer the old question. If you are not sure, return nothing. Keep explanations neutral and under 20 words. Never judge the learner. Never say which statement is correct. Return only JSON matching the schema.";

const RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    connections: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          kind: {
            type: 'STRING',
            enum: ['changed_mind', 'possibly_resolved', 'recurring_doubt', 'builds_on'],
          },
          new_item_id: { type: 'STRING' },
          old_item_id: { type: 'STRING' },
          explanation: { type: 'STRING' },
          confidence: { type: 'NUMBER' },
        },
        required: ['kind', 'new_item_id', 'old_item_id', 'explanation', 'confidence'],
      },
    },
  },
  required: ['connections'],
};

type ConnectionKind =
  | 'changed_mind'
  | 'possibly_resolved'
  | 'recurring_doubt'
  | 'builds_on';

const KIND_PRIORITY: Record<ConnectionKind, number> = {
  changed_mind: 1,
  possibly_resolved: 2,
  recurring_doubt: 3,
  builds_on: 4,
};

interface GeminiConnection {
  kind: ConnectionKind;
  new_item_id: string;
  old_item_id: string;
  explanation: string;
  confidence: number;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const geminiApiKey = Deno.env.get('GEMINI_API_KEY');
    if (!geminiApiKey) {
      return jsonResponse({ error: "AI isn't set up yet" }, 500);
    }

    const geminiModel = Deno.env.get('GEMINI_MODEL') ?? 'gemini-3.8-flash';
    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
    const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
    const authHeader = req.headers.get('Authorization') ?? '';

    const supabase = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
    });

    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return jsonResponse({ error: 'Unauthorized' }, 401);
    }

    const body = await req.json().catch(() => null);
    const noteId = body?.note_id as string | undefined;
    if (!noteId) {
      return jsonResponse({ error: 'Missing note_id' }, 400);
    }

    // Fetch the note
    const { data: note, error: noteError } = await supabase
      .from('notes')
      .select('id, user_id, recorded_at, title')
      .eq('id', noteId)
      .eq('user_id', user.id)
      .maybeSingle();

    if (noteError || !note) {
      return jsonResponse({ error: 'Note not found' }, 404);
    }

    // Check if connections already computed for this note
    const { data: existingConnections } = await supabase
      .from('connections')
      .select('id')
      .eq('note_id', noteId)
      .eq('user_id', user.id)
      .limit(1);

    if (existingConnections && existingConnections.length > 0) {
      return jsonResponse({ has_earlier_notes: true, already_checked: true });
    }

    // Fetch items for this note
    const { data: newItems, error: itemsError } = await supabase
      .from('items')
      .select('id, type, text, embedding')
      .eq('note_id', noteId)
      .eq('user_id', user.id);

    if (itemsError) {
      return jsonResponse({ error: 'Failed to load note items' }, 500);
    }

    if (!newItems || newItems.length === 0) {
      return jsonResponse({ has_earlier_notes: true, connections: [] });
    }

    const tStart = Date.now();
    const context = await getLearnerContext(
      supabase,
      user.id,
      note.id,
      note.recorded_at,
      newItems
    );
    const contextMs = Date.now() - tStart;

    if (!context.hasEarlierNotes) {
      console.log(`find-connections timings: context=${contextMs}ms (no earlier notes)`);
      return jsonResponse({ has_earlier_notes: false, connections: [] });
    }

    if (context.candidates.length === 0) {
      console.log(`find-connections timings: context=${contextMs}ms (0 candidates)`);
      return jsonResponse({ has_earlier_notes: true, connections: [] });
    }

    // Fetch already-shown pairs for this user so we never repeat them
    const { data: priorPairs } = await supabase
      .from('connections')
      .select('new_item_id, old_item_id')
      .eq('user_id', user.id);

    const seenPairSet = new Set(
      (priorPairs ?? []).map((p) => `${p.new_item_id}:${p.old_item_id}`)
    );

    const payload = {
      new_note: {
        date: note.recorded_at,
        title: note.title,
      },
      new_items: newItems.map((i) => ({
        id: i.id,
        type: i.type,
        text: i.text,
      })),
      old_items: context.candidates.map((c) => ({
        id: c.id,
        type: c.type,
        text: c.text,
        status: c.status,
        note_date: c.note_recorded_at,
        note_title: c.note_title,
      })),
    };

    const tGemini = Date.now();
    const geminiRes = await callGeminiGenerateContent({
      apiKey: geminiApiKey,
      primaryModel: geminiModel,
      body: JSON.stringify({
        systemInstruction: {
          parts: [{ text: SYSTEM_INSTRUCTION }],
        },
        contents: [
          {
            role: 'user',
            parts: [{ text: JSON.stringify(payload) }],
          },
        ],
        generationConfig: {
          responseMimeType: 'application/json',
          responseSchema: RESPONSE_SCHEMA,
          temperature: 0.1,
          thinkingConfig: {
            thinkingLevel: 'LOW',
          },
        },
      }),
    });
    const geminiMs = Date.now() - tGemini;

    if (!geminiRes.ok) {
      const errText = await geminiRes.text();
      console.error('find-connections Gemini error:', geminiRes.status, errText);
      return jsonResponse({ has_earlier_notes: true, connections: [] });
    }

    const geminiData = await geminiRes.json();
    const rawJsonText = geminiData?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawJsonText) {
      return jsonResponse({ has_earlier_notes: true, connections: [] });
    }

    const parsed = JSON.parse(rawJsonText) as { connections: GeminiConnection[] };
    const newItemIds = new Set(newItems.map((i) => i.id));
    const candidateById = new Map<string, ContextCandidate>(
      context.candidates.map((c) => [c.id, c])
    );

    // Server-side validation
    const valid = (parsed.connections ?? []).filter((c) => {
      if (!c || !newItemIds.has(c.new_item_id)) return false;
      const oldCandidate = candidateById.get(c.old_item_id);
      if (!oldCandidate) return false;
      if (typeof c.confidence !== 'number' || c.confidence < 0.75) return false;
      if (seenPairSet.has(`${c.new_item_id}:${c.old_item_id}`)) return false;
      return true;
    });

    // Sort by priority order, then confidence desc
    valid.sort((a, b) => {
      const pDiff = KIND_PRIORITY[a.kind] - KIND_PRIORITY[b.kind];
      if (pDiff !== 0) return pDiff;
      return b.confidence - a.confidence;
    });

    const hasHigherPriority = valid.some((c) => c.kind !== 'builds_on');
    let selected: GeminiConnection[];
    if (hasHigherPriority) {
      selected = valid.filter((c) => c.kind !== 'builds_on').slice(0, 2);
    } else {
      selected = valid.filter((c) => c.kind === 'builds_on').slice(0, 1);
    }

    if (selected.length === 0) {
      return jsonResponse({ has_earlier_notes: true, connections: [] });
    }

    const rowsToInsert = selected.map((c) => ({
      user_id: user.id,
      note_id: note.id,
      new_item_id: c.new_item_id,
      old_item_id: c.old_item_id,
      kind: c.kind,
      explanation: c.explanation.trim(),
      confidence: c.confidence,
    }));

    const { data: inserted, error: insertError } = await supabase
      .from('connections')
      .insert(rowsToInsert)
      .select();

    if (insertError) {
      console.error('connections insert error:', insertError);
      return jsonResponse({ error: 'Failed to save connections' }, 500);
    }

    if (inserted && inserted.length > 0) {
      await supabase.from('events').insert(
        inserted.map((conn) => ({
          user_id: user.id,
          name: 'connection_shown',
          props: {
            connection_id: conn.id,
            kind: conn.kind,
            note_id: note.id,
          },
        }))
      );
    }

    console.log(
      `find-connections timings: context=${contextMs}ms gemini=${geminiMs}ms total=${Date.now() - tStart}ms candidates=${context.candidates.length} selected=${selected.length}`
    );

    return jsonResponse({
      has_earlier_notes: true,
      connections: inserted ?? [],
    });
  } catch (err) {
    console.error('find-connections error:', err);
    return jsonResponse({ error: 'Unexpected error finding connections' }, 500);
  }
});
