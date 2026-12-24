import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { callGeminiGenerateContent } from '../_shared/gemini.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const TOPIC_LINK_INSTRUCTION =
  "Assign a short subject topic (1 to 3 words, a noun/subject like 'Thermodynamics' or 'Entropy', never an action) for this item the learner wants to learn. Given existing topics (id and name) and the item text, return an existing topic_id if it clearly fits, OR a short 1 to 3 word subject new_topic_name. Never return null for both. Return only JSON.";

const TOPIC_LINK_SCHEMA = {
  type: 'OBJECT',
  properties: {
    topic_id: { type: 'STRING', nullable: true },
    new_topic_name: { type: 'STRING', nullable: true },
  },
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

function deriveFallbackTopicName(text: string): string {
  const stripped = text
    .trim()
    .replace(
      /^(i\s+(need|want)\s+to\s+|need\s+to\s+|want\s+to\s+)?(learn\s+how\s+to\s+|learn\s+about\s+|learn\s+|study\s+|read\s+about\s+|read\s+|understand\s+|practice\s+|explore\s+|how\s+to\s+|why\s+)/i,
      ''
    )
    .replace(/[.?!]+$/, '')
    .trim();
  const words = (stripped || text.trim()).split(/\s+/).filter(Boolean).slice(0, 3);
  if (words.length === 0) return 'General';
  const joined = words.join(' ');
  return joined.charAt(0).toUpperCase() + joined.slice(1);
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
    const text = (body?.text as string | undefined)?.trim();
    const sourceConversationId =
      (body?.source_conversation_id as string | undefined) ?? null;

    if (!text) {
      return jsonResponse({ error: 'Missing text' }, 400);
    }

    // Check if the source conversation is already scoped to a topic
    let topicId: string | null = null;
    let topicName = '';

    if (sourceConversationId) {
      const { data: conv } = await supabase
        .from('conversations')
        .select('scope_type, scope_id')
        .eq('id', sourceConversationId)
        .eq('user_id', user.id)
        .maybeSingle();

      if (conv?.scope_type === 'topic' && conv.scope_id) {
        const { data: existingTopic } = await supabase
          .from('topics')
          .select('id, name')
          .eq('id', conv.scope_id)
          .eq('user_id', user.id)
          .maybeSingle();
        if (existingTopic) {
          topicId = existingTopic.id;
          topicName = existingTopic.name;
        }
      }
    }

    if (!topicId) {
      const { data: existingTopics } = await supabase
        .from('topics')
        .select('id, name')
        .eq('user_id', user.id);

      const topicsList = (existingTopics ?? []) as Array<{ id: string; name: string }>;
      const topicById = new Map(topicsList.map((t) => [t.id, t]));
      const topicByLower = new Map(
        topicsList.map((t) => [t.name.trim().toLowerCase(), t])
      );

      const linkRes = await callGeminiGenerateContent({
        apiKey: geminiApiKey,
        primaryModel: geminiModel,
        timeoutMs: 12000,
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: TOPIC_LINK_INSTRUCTION }] },
          contents: [
            {
              role: 'user',
              parts: [
                {
                  text: JSON.stringify({
                    existing_topics: topicsList,
                    item_text: text,
                  }),
                },
              ],
            },
          ],
          generationConfig: {
            responseMimeType: 'application/json',
            responseSchema: TOPIC_LINK_SCHEMA,
            temperature: 0.1,
            thinkingConfig: { thinkingLevel: 'LOW' },
          },
        }),
      });

      if (linkRes.ok) {
        const linkData = await linkRes.json();
        const rawJson = linkData?.candidates?.[0]?.content?.parts?.[0]?.text;
        if (rawJson) {
          const parsed = JSON.parse(rawJson) as {
            topic_id?: string | null;
            new_topic_name?: string | null;
          };
          if (parsed.topic_id && topicById.has(parsed.topic_id)) {
            const match = topicById.get(parsed.topic_id)!;
            topicId = match.id;
            topicName = match.name;
          } else if (parsed.new_topic_name?.trim()) {
            const cleanName = parsed.new_topic_name
              .trim()
              .split(/\s+/)
              .filter(Boolean)
              .slice(0, 3)
              .join(' ');
            const existing = topicByLower.get(cleanName.toLowerCase());
            if (existing) {
              topicId = existing.id;
              topicName = existing.name;
            } else if (cleanName) {
              const { data: created } = await supabase
                .from('topics')
                .insert({ user_id: user.id, name: cleanName })
                .select('id, name')
                .single();
              if (created) {
                topicId = created.id;
                topicName = created.name;
                await supabase.from('events').insert({
                  user_id: user.id,
                  name: 'topic_created',
                  props: { topic_id: created.id, name: created.name },
                });
              }
            }
          }
        }
      }

      if (!topicId) {
        const fallbackName = deriveFallbackTopicName(text);
        const existing = topicByLower.get(fallbackName.toLowerCase());
        if (existing) {
          topicId = existing.id;
          topicName = existing.name;
        } else {
          const { data: created } = await supabase
            .from('topics')
            .insert({ user_id: user.id, name: fallbackName })
            .select('id, name')
            .single();
          if (created) {
            topicId = created.id;
            topicName = created.name;
            await supabase.from('events').insert({
              user_id: user.id,
              name: 'topic_created',
              props: { topic_id: created.id, name: created.name },
            });
          }
        }
      }
    }

    const embedding = await embedText(geminiApiKey, embedModel, embedDim, text);

    const { data: insertedItem, error: insertErr } = await supabase
      .from('items')
      .insert({
        user_id: user.id,
        note_id: null,
        source_conversation_id: sourceConversationId,
        type: 'todo',
        text,
        source_quote: null,
        status: 'open',
        edited_by_user: false,
        topic_id: topicId,
        embedding: embedding ? JSON.stringify(embedding) : null,
      })
      .select('id, topic_id')
      .single();

    if (insertErr || !insertedItem) {
      return jsonResponse({ error: 'Could not save item' }, 500);
    }

    if (topicId) {
      await supabase
        .from('topics')
        .update({ last_activity_at: new Date().toISOString() })
        .eq('id', topicId);
    }

    await supabase.from('events').insert({
      user_id: user.id,
      name: 'learn_item_saved_from_ask',
      props: {
        item_id: insertedItem.id,
        topic_id: topicId,
        source_conversation_id: sourceConversationId,
      },
    });

    return jsonResponse({
      item_id: insertedItem.id,
      topic_id: topicId,
      topic_name: topicName,
    });
  } catch (err) {
    console.error('save-learn-item error:', err);
    return jsonResponse({ error: 'Could not save item' }, 500);
  }
});
