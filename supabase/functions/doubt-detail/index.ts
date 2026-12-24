import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { callGeminiGenerateContent } from '../_shared/gemini.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const SUGGESTIONS_INSTRUCTION =
  'You help a learner figure out what to study next to resolve a specific doubt. Given their doubt and any related notes they wrote, suggest exactly 3 foundational concepts to study next. Each suggestion has a short concept name (2 to 5 words) and one calm sentence explaining why it helps. Never include URLs, book titles, emojis, or exclamation marks. Match the language of the doubt (English or Hinglish in Roman script). Return only JSON matching the schema.';

const SUGGESTIONS_SCHEMA = {
  type: 'OBJECT',
  properties: {
    suggestions: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          concept: { type: 'STRING' },
          reason: { type: 'STRING' },
        },
        required: ['concept', 'reason'],
      },
    },
  },
  required: ['suggestions'],
};

const SIMILARITY_THRESHOLD = 0.65;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

async function embedText(
  apiKey: string,
  embedModel: string,
  embedDim: number,
  text: string
): Promise<number[] | null> {
  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${embedModel}:embedContent?key=${apiKey}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: `models/${embedModel}`,
        content: { parts: [{ text }] },
        outputDimensionality: embedDim,
      }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return null;
    const data = await res.json();
    const values = data?.embedding?.values;
    return Array.isArray(values) ? values : null;
  } catch {
    return null;
  }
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
    const embedModel = Deno.env.get('GEMINI_EMBED_MODEL') ?? 'gemini-embedding-001';
    const embedDim = Number(Deno.env.get('EMBED_DIM') ?? '768');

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
    const itemId = body?.item_id as string | undefined;
    if (!itemId) {
      return jsonResponse({ error: 'Missing item_id' }, 400);
    }

    const { data: doubt, error: doubtError } = await supabase
      .from('items')
      .select('id, note_id, type, text, topic_id, study_suggestions, embedding')
      .eq('id', itemId)
      .eq('user_id', user.id)
      .maybeSingle();

    if (doubtError || !doubt) {
      return jsonResponse({ error: 'Doubt not found' }, 404);
    }

    const tStart = Date.now();

    // 1. "From your notes": up to 3 related note-type quotes above threshold
    let queryEmbedding = doubt.embedding;
    if (!queryEmbedding) {
      const vec = await embedText(geminiApiKey, embedModel, embedDim, doubt.text);
      if (vec) queryEmbedding = JSON.stringify(vec);
    }

    const relatedQuotes: Array<{
      item_id: string;
      note_id: string;
      quote: string;
      date: string;
    }> = [];

    if (queryEmbedding) {
      const { data: matches } = await supabase.rpc('match_items', {
        p_user_id: user.id,
        p_query_embedding: queryEmbedding,
        p_before_timestamp: new Date(Date.now() + 60_000).toISOString(),
        p_limit: 8,
      });

      for (const row of matches ?? []) {
        if (row.id === doubt.id) continue;
        if (row.type !== 'note') continue;
        if (typeof row.similarity === 'number' && row.similarity < SIMILARITY_THRESHOLD) {
          continue;
        }
        relatedQuotes.push({
          item_id: row.id,
          note_id: row.note_id,
          quote: row.text,
          date: row.note_recorded_at,
        });
        if (relatedQuotes.length >= 3) break;
      }
    }

    // 2. "What to study next": cached or generated once
    let suggestions = Array.isArray(doubt.study_suggestions)
      ? doubt.study_suggestions
      : null;

    if (!suggestions || suggestions.length === 0) {
      const geminiRes = await callGeminiGenerateContent({
        apiKey: geminiApiKey,
        primaryModel: geminiModel,
        timeoutMs: 20000,
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: SUGGESTIONS_INSTRUCTION }] },
          contents: [
            {
              role: 'user',
              parts: [
                {
                  text: JSON.stringify({
                    doubt: doubt.text,
                    related_notes: relatedQuotes.map((q) => q.quote),
                  }),
                },
              ],
            },
          ],
          generationConfig: {
            responseMimeType: 'application/json',
            responseSchema: SUGGESTIONS_SCHEMA,
            temperature: 0.2,
            thinkingConfig: { thinkingLevel: 'LOW' },
          },
        }),
      });

      if (!geminiRes.ok) {
        return jsonResponse(
          {
            related_quotes: relatedQuotes,
            study_suggestions: [],
            error: 'Could not generate study suggestions.',
          },
          502
        );
      }

      const geminiData = await geminiRes.json();
      const rawText = geminiData?.candidates?.[0]?.content?.parts?.[0]?.text;
      if (rawText) {
        const parsed = JSON.parse(rawText) as {
          suggestions: Array<{ concept: string; reason: string }>;
        };
        suggestions = (parsed.suggestions ?? []).slice(0, 3);

        if (suggestions.length > 0) {
          await supabase
            .from('items')
            .update({ study_suggestions: suggestions })
            .eq('id', doubt.id)
            .eq('user_id', user.id);
        }
      } else {
        suggestions = [];
      }
    }

    await supabase.from('events').insert({
      user_id: user.id,
      name: 'study_suggestions_opened',
      props: { item_id: doubt.id },
    });

    console.log(
      `doubt-detail timing: ${Date.now() - tStart}ms quotes=${relatedQuotes.length} suggestions=${suggestions.length}`
    );

    return jsonResponse({
      related_quotes: relatedQuotes,
      study_suggestions: suggestions,
    });
  } catch (err) {
    console.error('doubt-detail error:', err);
    return jsonResponse({ error: 'Could not load doubt details' }, 500);
  }
});
