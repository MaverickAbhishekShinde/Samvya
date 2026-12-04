import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { callGeminiGenerateContent } from '../_shared/gemini.ts';
import { regenerateTopicSummary } from '../_shared/topicSummary.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const WRAP_UP_INSTRUCTION =
  "You extract learnable items from ONLY a learner's own spoken turns in a conversation (the assistant's turns are NOT shown to you). Write Hinglish in Roman script exactly as spoken; never translate. Never add facts, never invent anything the learner did not say or restate in their own words. Produce a clean_text combining their thoughts, a short plain title (max 6 words), and items typed 'note' (understood/learned), 'doubt' (question), or 'todo' (topic to learn). For each item copy a supporting sentence verbatim from clean_text. If the learner said nothing worth saving, return has_items=false and an empty items list. Return only JSON matching the schema.";

const WRAP_UP_SCHEMA = {
  type: 'OBJECT',
  properties: {
    has_items: { type: 'BOOLEAN' },
    title: { type: 'STRING' },
    clean_text: { type: 'STRING' },
    items: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          type: { type: 'STRING', enum: ['note', 'doubt', 'todo'] },
          text: { type: 'STRING' },
          source_quote: { type: 'STRING' },
        },
        required: ['type', 'text', 'source_quote'],
      },
    },
  },
  required: ['has_items', 'title', 'clean_text', 'items'],
};

const TOPIC_LINK_INSTRUCTION =
  "You organize extracted items into short subject topics (1 to 3 words, a noun/subject like 'Thermodynamics', 'Tandoori chicken', never an action). Given existing topics (id and name) and items (index, type, text), assign an existing topic_id or propose a new_topic_name. Rules: (1) Every 'todo' item MUST have a topic. (2) For 'note' and 'doubt', prefer null over a wrong link and create at most 2 new topics. Return only JSON.";

const TOPIC_LINK_SCHEMA = {
  type: 'OBJECT',
  properties: {
    links: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          index: { type: 'INTEGER' },
          topic_id: { type: 'STRING', nullable: true },
          new_topic_name: { type: 'STRING', nullable: true },
        },
        required: ['index'],
      },
    },
  },
  required: ['links'],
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
      /^(i\s+(need|want)\s+to\s+|need\s+to\s+|want\s+to\s+)?(learn\s+how\s+to\s+|learn\s+about\s+|learn\s+|study\s+|read\s+about\s+|read\s+|understand\s+|practice\s+|explore\s+|how\s+to\s+|cook\s+|make\s+)/i,
      ''
    )
    .replace(/[.?!]+$/, '')
    .trim();
  const words = (stripped || text.trim()).split(/\s+/).filter(Boolean).slice(0, 3);
  if (words.length === 0) return 'General';
  const joined = words.join(' ');
  return joined.charAt(0).toUpperCase() + joined.slice(1);
}

async function embedTextsBatch(
  apiKey: string,
  embedModel: string,
  embedDim: number,
  texts: string[]
): Promise<number[][]> {
  if (texts.length === 0) return [];
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${embedModel}:batchEmbedContents?key=${apiKey}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      requests: texts.map((text) => ({
        model: `models/${embedModel}`,
        content: { parts: [{ text }] },
        outputDimensionality: embedDim,
      })),
    }),
  });
  if (!res.ok) {
    throw new Error(`Batch embedding failed (${res.status})`);
  }
  const data = await res.json();
  return (data?.embeddings ?? []).map((e: { values: number[] }) => e.values);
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
    const conversationId = body?.conversation_id as string | undefined;
    const commit = Boolean(body?.commit);

    if (!conversationId) {
      return jsonResponse({ error: 'Missing conversation_id' }, 400);
    }

    const { data: conversation, error: convError } = await supabase
      .from('conversations')
      .select('id, user_id, scope_type, scope_id, title')
      .eq('id', conversationId)
      .eq('user_id', user.id)
      .maybeSingle();

    if (convError || !conversation) {
      return jsonResponse({ error: 'Conversation not found' }, 404);
    }

    // Fetch ONLY the learner's own turns
    const { data: userMsgs, error: msgsError } = await supabase
      .from('messages')
      .select('content, created_at')
      .eq('conversation_id', conversationId)
      .eq('role', 'user')
      .order('created_at', { ascending: true });

    if (msgsError) {
      return jsonResponse({ error: 'Failed to load messages' }, 500);
    }

    const rawUserTurns = (userMsgs ?? []).map((m) => m.content.trim()).filter(Boolean);
    if (rawUserTurns.length === 0) {
      return jsonResponse({ has_items: false, items: [] });
    }

    // COMMIT MODE: save the user-reviewed items into notes + items
    if (commit) {
      const reviewedItems = (body?.items ?? []) as Array<{
        type: 'note' | 'doubt' | 'todo';
        text: string;
        source_quote: string | null;
        topic_id: string | null;
      }>;
      const cleanText = (body?.clean_text as string | undefined)?.trim() || rawUserTurns.join('\n\n');
      const title = (body?.title as string | undefined)?.trim() || 'Talk back note';

      if (reviewedItems.length === 0) {
        return jsonResponse({ note_id: null, saved_count: 0 });
      }

      const embeddings = await embedTextsBatch(
        geminiApiKey,
        embedModel,
        embedDim,
        reviewedItems.map((it) => it.text)
      );

      const recordedAt = new Date().toISOString();
      const { data: noteRow, error: noteErr } = await supabase
        .from('notes')
        .insert({
          user_id: user.id,
          recorded_at: recordedAt,
          duration_sec: 0,
          title,
          raw_transcript: rawUserTurns.join('\n\n'),
          clean_text: cleanText,
        })
        .select('id')
        .single();

      if (noteErr || !noteRow) {
        return jsonResponse({ error: 'Failed to save note' }, 500);
      }

      const itemRows = reviewedItems.map((it, idx) => ({
        note_id: noteRow.id,
        user_id: user.id,
        type: it.type,
        text: it.text.trim(),
        source_quote: it.source_quote,
        status: 'open',
        edited_by_user: false,
        topic_id: it.topic_id,
        embedding: JSON.stringify(embeddings[idx]),
      }));

      const { error: itemsErr } = await supabase.from('items').insert(itemRows);
      if (itemsErr) {
        return jsonResponse({ error: 'Failed to save items' }, 500);
      }

      await supabase.from('events').insert({
        user_id: user.id,
        name: 'items_saved_from_conversation',
        props: {
          conversation_id: conversationId,
          note_id: noteRow.id,
          item_count: reviewedItems.length,
        },
      });

      const noteTopicIds = Array.from(
        new Set(
          reviewedItems
            .filter((it) => it.type === 'note' && it.topic_id)
            .map((it) => it.topic_id!)
        )
      );

      if (noteTopicIds.length > 0) {
        const bgTask = Promise.all(
          noteTopicIds.map((topicId) =>
            regenerateTopicSummary({
              supabase,
              apiKey: geminiApiKey,
              model: geminiModel,
              topicId,
              userId: user.id,
            })
          )
        ).catch(() => {});

        const edgeRuntime = (globalThis as unknown as {
          EdgeRuntime?: { waitUntil?: (p: Promise<unknown>) => void };
        }).EdgeRuntime;
        if (edgeRuntime?.waitUntil) {
          edgeRuntime.waitUntil(bgTask);
        }
      }

      return jsonResponse({ note_id: noteRow.id, saved_count: reviewedItems.length });
    }

    // PREVIEW / EXTRACTION MODE
    const tStart = Date.now();
    const geminiRes = await callGeminiGenerateContent({
      apiKey: geminiApiKey,
      primaryModel: geminiModel,
      timeoutMs: 20000,
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: WRAP_UP_INSTRUCTION }] },
        contents: [
          {
            role: 'user',
            parts: [{ text: `Learner's own turns:\n${rawUserTurns.join('\n')}` }],
          },
        ],
        generationConfig: {
          responseMimeType: 'application/json',
          responseSchema: WRAP_UP_SCHEMA,
          temperature: 0.1,
          thinkingConfig: { thinkingLevel: 'LOW' },
        },
      }),
    });

    if (!geminiRes.ok) {
      return jsonResponse({ error: 'Could not wrap up conversation' }, 502);
    }

    const geminiData = await geminiRes.json();
    const rawJson = geminiData?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawJson) {
      return jsonResponse({ has_items: false, items: [] });
    }

    const parsed = JSON.parse(rawJson) as {
      has_items: boolean;
      title: string;
      clean_text: string;
      items: Array<{ type: 'note' | 'doubt' | 'todo'; text: string; source_quote: string }>;
    };

    await supabase.from('events').insert({
      user_id: user.id,
      name: 'conversation_wrapped_up',
      props: { conversation_id: conversationId },
    });

    if (!parsed.has_items || !Array.isArray(parsed.items) || parsed.items.length === 0) {
      return jsonResponse({ has_items: false, items: [] });
    }

    const cleanText = parsed.clean_text?.trim() || rawUserTurns.join('\n\n');
    const title = (parsed.title || 'Talk back note')
      .replace(/^["'“”]+|["'“”]+$/g, '')
      .split(/\s+/)
      .slice(0, 6)
      .join(' ');

    const validItems = parsed.items
      .slice(0, 8)
      .filter((it) => it?.text?.trim())
      .map((it) => ({
        type: it.type,
        text: it.text.trim(),
        source_quote:
          it.source_quote && cleanText.includes(it.source_quote.trim())
            ? it.source_quote.trim()
            : null,
        topic_id:
          conversation.scope_type === 'topic' && conversation.scope_id
            ? conversation.scope_id
            : null,
      }));

    // Auto-link topics if conversation is still in home scope (or for todo items)
    const { data: existingTopics } = await supabase
      .from('topics')
      .select('id, name')
      .eq('user_id', user.id);

    const topicsList = (existingTopics ?? []) as Array<{ id: string; name: string }>;
    const topicIdSet = new Set(topicsList.map((t) => t.id));
    const topicByLower = new Map(topicsList.map((t) => [t.name.trim().toLowerCase(), t.id]));

    const needsLinking = validItems.some((it) => !it.topic_id);
    if (needsLinking && validItems.length > 0) {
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
                    items: validItems.map((it, index) => ({
                      index,
                      type: it.type,
                      text: it.text,
                    })),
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
        const linkJson = linkData?.candidates?.[0]?.content?.parts?.[0]?.text;
        if (linkJson) {
          const parsedLinks = JSON.parse(linkJson) as {
            links: Array<{ index: number; topic_id?: string | null; new_topic_name?: string | null }>;
          };
          let newNonTodo = 0;
          for (const entry of parsedLinks.links ?? []) {
            if (entry.index < 0 || entry.index >= validItems.length) continue;
            if (validItems[entry.index].topic_id) continue;

            if (entry.topic_id && topicIdSet.has(entry.topic_id)) {
              validItems[entry.index].topic_id = entry.topic_id;
              continue;
            }
            const rawNew = entry.new_topic_name?.trim();
            if (rawNew) {
              const cleanName = rawNew.split(/\s+/).filter(Boolean).slice(0, 3).join(' ');
              const lower = cleanName.toLowerCase();
              const existingMatch = topicByLower.get(lower);
              if (existingMatch) {
                validItems[entry.index].topic_id = existingMatch;
              } else if (validItems[entry.index].type === 'todo' || newNonTodo < 2) {
                const { data: created } = await supabase
                  .from('topics')
                  .insert({ user_id: user.id, name: cleanName })
                  .select('id, name')
                  .single();
                if (created) {
                  if (validItems[entry.index].type !== 'todo') newNonTodo += 1;
                  topicIdSet.add(created.id);
                  topicByLower.set(lower, created.id);
                  validItems[entry.index].topic_id = created.id;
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
      }

      // Guarantee every 'todo' item has a topic
      for (const it of validItems) {
        if (it.type !== 'todo' || it.topic_id) continue;
        const fallbackName = deriveFallbackTopicName(it.text);
        const existingMatch = topicByLower.get(fallbackName.toLowerCase());
        if (existingMatch) {
          it.topic_id = existingMatch;
        } else {
          const { data: created } = await supabase
            .from('topics')
            .insert({ user_id: user.id, name: fallbackName })
            .select('id, name')
            .single();
          if (created) {
            topicIdSet.add(created.id);
            topicByLower.set(fallbackName.toLowerCase(), created.id);
            it.topic_id = created.id;
          }
        }
      }
    }

    console.log(
      `wrap-up-conversation timing: ${Date.now() - tStart}ms items=${validItems.length}`
    );

    return jsonResponse({
      has_items: true,
      title,
      clean_text: cleanText,
      items: validItems,
    });
  } catch (err) {
    console.error('wrap-up-conversation error:', err);
    return jsonResponse({ error: 'Could not wrap up conversation' }, 500);
  }
});
