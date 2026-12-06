import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { callGeminiGenerateContent } from '../_shared/gemini.ts';
import { regenerateTopicSummary } from '../_shared/topicSummary.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const SYSTEM_INSTRUCTION =
  "You turn a learner's spoken ramble into a faithful written note. The speaker uses English, Hinglish, or both. Write Hinglish in Roman script exactly as spoken; never translate. Never add facts, never correct the speaker, never summarize away detail. Remove only fillers, false starts and repetition. First classify intent: 'ask' if the speaker is addressing the app and asking about their own notes, history, progress or plans (for example 'what did I say about X', 'what am I confused about', 'what is on my list', 'what should I revisit', 'summarize this week') or telling the app to do something; 'capture' for everything else, including subject questions like 'what is entropy?' (those stay doubts) and any ramble about learning. When unsure, choose 'capture'. If intent is 'ask', you may return an empty items list. Otherwise extract items the speaker actually expressed into three types: 'note' (something they understood or want to remember, max 25 words), 'doubt' (a specific question they don't understand), or 'todo' (a topic they want to learn or read later). If the speaker explicitly says where to put something (such as 'add this to doubts' or 'put this in to do'), obey that. For each item copy a supporting sentence verbatim from your clean text. If a time for a reminder was spoken, resolve it using the provided current datetime and timezone. If nothing is learnable, return an empty items list. Return only JSON matching the schema.";

const RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    has_speech: { type: 'BOOLEAN' },
    intent: { type: 'STRING', enum: ['capture', 'ask'] },
    raw_transcript: { type: 'STRING' },
    clean_text: { type: 'STRING' },
    title: { type: 'STRING' },
    items: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          type: { type: 'STRING', enum: ['note', 'doubt', 'todo'] },
          text: { type: 'STRING' },
          source_quote: { type: 'STRING' },
          reminder_at: { type: 'STRING', nullable: true },
        },
        required: ['type', 'text', 'source_quote'],
      },
    },
  },
  required: ['has_speech', 'intent', 'raw_transcript', 'clean_text', 'title', 'items'],
};

const TOPIC_LINK_INSTRUCTION =
  "You organize a learner's extracted items into short subject topics (1 to 3 words, a noun/subject like 'Thermodynamics', 'Tandoori chicken', 'Pointers in C', never an action like 'learn how to cook' or 'study entropy today'). Given existing topics (id and name) and new items (index, type, text), assign each item to an existing topic_id whenever it clearly fits, OR propose a new_topic_name. Rules: (1) Every 'todo' item MUST have a topic: always return an existing topic_id or a short 1-3 word subject new_topic_name, never null for 'todo'. (2) For 'note' and 'doubt' items, prefer null over a wrong link and create at most 2 new topics. Return only JSON.";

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

interface ExtractedItem {
  type: 'note' | 'doubt' | 'todo';
  text: string;
  source_quote: string | null;
  reminder_at?: string | null;
}

interface GeminiNoteResult {
  has_speech: boolean;
  intent: 'capture' | 'ask';
  raw_transcript: string;
  clean_text: string;
  title: string;
  items: ExtractedItem[];
}

function uint8ToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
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
function clampTitle(rawTitle: string): string {
  const cleaned = rawTitle.replace(/^["'“”]+|["'“”]+$/g, '').trim();
  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length === 0) return 'Untitled note';
  return words.slice(0, 6).join(' ');
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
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
    const errText = await res.text();
    throw new Error(`Batch embedding failed (${res.status}): ${errText}`);
  }

  const data = await res.json();
  const embeddings = data?.embeddings;
  if (!Array.isArray(embeddings) || embeddings.length !== texts.length) {
    throw new Error('Batch embedding response length mismatch');
  }
  return embeddings.map((e: { values: number[] }) => e.values);
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const geminiApiKey = Deno.env.get('GEMINI_API_KEY');
    if (!geminiApiKey) {
      console.error('Missing GEMINI_API_KEY secret in process-note');
      return jsonResponse(
        { error_code: 'AI_NOT_CONFIGURED', error: "AI isn't set up yet" },
        500
      );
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

    const contentType = req.headers.get('content-type') ?? '';
    let base64Audio = '';
    let mimeType = 'audio/mp4';
    let recordedAt = new Date().toISOString();
    let durationSec = 0;
    let currentDatetime = new Date().toISOString();
    let timezone = 'UTC';
    let forceCapture = false;

    if (contentType.includes('application/json')) {
      const body = await req.json().catch(() => null);
      if (!body?.audio_base64) {
        return jsonResponse({ error: 'Missing audio data' }, 400);
      }
      base64Audio = body.audio_base64;
      mimeType = body.mime_type || 'audio/mp4';
      recordedAt = body.recorded_at || recordedAt;
      durationSec = Math.max(0, Math.round(Number(body.duration_sec ?? 0)));
      currentDatetime = body.current_datetime || currentDatetime;
      timezone = body.timezone || 'UTC';
      forceCapture = Boolean(body.force_capture);
    } else {
      const formData = await req.formData();
      const audioFile = formData.get('audio');
      if (!(audioFile instanceof File)) {
        return jsonResponse({ error: 'Missing audio file' }, 400);
      }
      recordedAt =
        (formData.get('recorded_at') as string | null) ?? recordedAt;
      durationSec = Math.max(
        0,
        Math.round(Number(formData.get('duration_sec') ?? '0'))
      );
      currentDatetime =
        (formData.get('current_datetime') as string | null) ?? currentDatetime;
      timezone = (formData.get('timezone') as string | null) ?? 'UTC';
      forceCapture = formData.get('force_capture') === 'true';

      const audioBytes = new Uint8Array(await audioFile.arrayBuffer());
      base64Audio = uint8ToBase64(audioBytes);
      mimeType = audioFile.type || 'audio/mp4';
    }

    let geminiBody = JSON.stringify({
      systemInstruction: {
        parts: [{ text: SYSTEM_INSTRUCTION }],
      },
      contents: [
        {
          role: 'user',
          parts: [
            {
              inlineData: {
                mimeType,
                data: base64Audio,
              },
            },
            {
              text: `Current datetime: ${currentDatetime}\nTimezone: ${timezone}`,
            },
          ],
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
    });
    base64Audio = '';

    const tStart = Date.now();
    const geminiRes = await callGeminiGenerateContent({
      apiKey: geminiApiKey,
      primaryModel: geminiModel,
      body: geminiBody,
    });
    geminiBody = '';
    const geminiMs = Date.now() - tStart;

    if (!geminiRes.ok) {
      const errText = await geminiRes.text();
      console.error('Gemini error:', geminiRes.status, errText);
      return jsonResponse(
        { error: 'Failed to process audio', detail: errText.slice(0, 400) },
        502
      );
    }

    const geminiData = await geminiRes.json();
    const rawJsonText = geminiData?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawJsonText) {
      console.error('Empty Gemini response:', JSON.stringify(geminiData));
      return jsonResponse({ error: 'Empty AI response' }, 502);
    }

    const parsed = JSON.parse(rawJsonText) as GeminiNoteResult;

    if (!parsed.has_speech || !parsed.raw_transcript?.trim()) {
      return jsonResponse({ has_speech: false }, 200);
    }

    if (!forceCapture && parsed.intent === 'ask') {
      await supabase.from('events').insert({
        user_id: user.id,
        name: 'recording_routed_to_ask',
        props: { duration_sec: durationSec },
      });
      return jsonResponse({
        has_speech: true,
        intent: 'ask',
        transcript: parsed.raw_transcript.trim(),
      });
    }

    if (forceCapture) {
      await supabase.from('events').insert({
        user_id: user.id,
        name: 'route_overridden',
        props: { duration_sec: durationSec },
      });
    }

    const cleanText = parsed.clean_text?.trim() || parsed.raw_transcript.trim();
    const title = clampTitle(parsed.title || 'Voice note');
    const rawItems = Array.isArray(parsed.items) ? parsed.items.slice(0, 8) : [];

    // Validate items & source quotes
    const validatedItems = rawItems
      .filter((item) => item?.text?.trim())
      .map((item) => {
        const quote = item.source_quote?.trim() ?? '';
        const validQuote = quote && cleanText.includes(quote) ? quote : null;

        let validReminder: string | null = null;
        if (
          (item.type === 'doubt' || item.type === 'todo') &&
          item.reminder_at
        ) {
          const parsedDate = new Date(item.reminder_at);
          if (!Number.isNaN(parsedDate.getTime())) {
            validReminder = parsedDate.toISOString();
          }
        }

        return {
          type: item.type,
          text: item.text.trim(),
          source_quote: validQuote,
          reminder_at: validReminder,
        };
      });

    // Generate embeddings in a single batch call
    const tEmbed = Date.now();
    const embeddings = await embedTextsBatch(
      geminiApiKey,
      embedModel,
      embedDim,
      validatedItems.map((item) => item.text)
    );
    const embedMs = Date.now() - tEmbed;

    // Auto-link items to existing topics or create up to 2 new topics
    const tTopics = Date.now();
    const itemTopicIds: (string | null)[] = validatedItems.map(() => null);
    if (validatedItems.length > 0) {
      try {
        const { data: existingTopics } = await supabase
          .from('topics')
          .select('id, name')
          .eq('user_id', user.id);

        const topicsList = (existingTopics ?? []) as { id: string; name: string }[];
        const topicIdSet = new Set(topicsList.map((t) => t.id));
        const topicByLowerName = new Map(
          topicsList.map((t) => [t.name.trim().toLowerCase(), t.id])
        );

        const linkRes = await callGeminiGenerateContent({
          apiKey: geminiApiKey,
          primaryModel: geminiModel,
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: TOPIC_LINK_INSTRUCTION }] },
            contents: [
              {
                role: 'user',
                parts: [
                  {
                    text: JSON.stringify({
                      existing_topics: topicsList,
                      items: validatedItems.map((it, idx) => ({
                        index: idx,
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
              links: Array<{
                index: number;
                topic_id?: string | null;
                new_topic_name?: string | null;
              }>;
            };

            let newTopicsCreatedNonTodo = 0;
            const touchedTopicIds = new Set<string>();

            for (const entry of parsedLinks.links ?? []) {
              if (
                typeof entry.index !== 'number' ||
                entry.index < 0 ||
                entry.index >= validatedItems.length
              ) {
                continue;
              }

              const itemType = validatedItems[entry.index].type;

              if (entry.topic_id && topicIdSet.has(entry.topic_id)) {
                itemTopicIds[entry.index] = entry.topic_id;
                touchedTopicIds.add(entry.topic_id);
                continue;
              }

              const rawNewName = entry.new_topic_name?.trim();
              if (rawNewName) {
                const words = rawNewName.split(/\s+/).filter(Boolean).slice(0, 3);
                const cleanTopicName = words.join(' ');
                const lower = cleanTopicName.toLowerCase();
                if (!cleanTopicName) continue;

                const existingMatch = topicByLowerName.get(lower);
                if (existingMatch) {
                  itemTopicIds[entry.index] = existingMatch;
                  touchedTopicIds.add(existingMatch);
                } else if (itemType === 'todo' || newTopicsCreatedNonTodo < 2) {
                  const { data: createdTopic } = await supabase
                    .from('topics')
                    .insert({
                      user_id: user.id,
                      name: cleanTopicName,
                      last_activity_at: recordedAt,
                    })
                    .select('id, name')
                    .single();

                  if (createdTopic) {
                    if (itemType !== 'todo') newTopicsCreatedNonTodo += 1;
                    topicIdSet.add(createdTopic.id);
                    topicByLowerName.set(lower, createdTopic.id);
                    itemTopicIds[entry.index] = createdTopic.id;
                    touchedTopicIds.add(createdTopic.id);

                    await supabase.from('events').insert({
                      user_id: user.id,
                      name: 'topic_created',
                      props: { topic_id: createdTopic.id, name: createdTopic.name },
                    });
                  }
                }
              }
            }

            // Guarantee every 'todo' item has a topic even if the model returned null
            for (let idx = 0; idx < validatedItems.length; idx++) {
              if (validatedItems[idx].type !== 'todo' || itemTopicIds[idx]) continue;

              const fallbackName = deriveFallbackTopicName(validatedItems[idx].text);
              const lower = fallbackName.toLowerCase();
              const existingMatch = topicByLowerName.get(lower);

              if (existingMatch) {
                itemTopicIds[idx] = existingMatch;
                touchedTopicIds.add(existingMatch);
              } else {
                const { data: createdTopic } = await supabase
                  .from('topics')
                  .insert({
                    user_id: user.id,
                    name: fallbackName,
                    last_activity_at: recordedAt,
                  })
                  .select('id, name')
                  .single();

                if (createdTopic) {
                  topicIdSet.add(createdTopic.id);
                  topicByLowerName.set(lower, createdTopic.id);
                  itemTopicIds[idx] = createdTopic.id;
                  touchedTopicIds.add(createdTopic.id);

                  await supabase.from('events').insert({
                    user_id: user.id,
                    name: 'topic_created',
                    props: { topic_id: createdTopic.id, name: createdTopic.name },
                  });
                }
              }
            }

            if (touchedTopicIds.size > 0) {
              await supabase
                .from('topics')
                .update({ last_activity_at: recordedAt })
                .in('id', Array.from(touchedTopicIds));
            }
          }
        }
      } catch (topicErr) {
        console.warn('Topic auto-linking skipped:', topicErr);
      }
    }
    const topicsMs = Date.now() - tTopics;
    console.log(
      `process-note timings: gemini=${geminiMs}ms embed=${embedMs}ms topics=${topicsMs}ms items=${validatedItems.length}`
    );

    // Save note
    const { data: noteRow, error: noteError } = await supabase
      .from('notes')
      .insert({
        user_id: user.id,
        recorded_at: recordedAt,
        duration_sec: durationSec,
        title,
        raw_transcript: parsed.raw_transcript.trim(),
        clean_text: cleanText,
      })
      .select()
      .single();

    if (noteError || !noteRow) {
      console.error('Note insert error:', noteError);
      return jsonResponse({ error: 'Failed to save note' }, 500);
    }

    let insertedItems: unknown[] = [];
    if (validatedItems.length > 0) {
      const itemRows = validatedItems.map((item, index) => ({
        note_id: noteRow.id,
        user_id: user.id,
        type: item.type,
        text: item.text,
        source_quote: item.source_quote,
        status: 'open',
        reminder_at: item.reminder_at,
        edited_by_user: false,
        topic_id: itemTopicIds[index],
        embedding: JSON.stringify(embeddings[index]),
      }));

      const { data: itemsData, error: itemsError } = await supabase
        .from('items')
        .insert(itemRows)
        .select('id, note_id, user_id, type, text, source_quote, status, reminder_at, edited_by_user, topic_id, created_at');

      if (itemsError) {
        console.error('Items insert error:', itemsError);
        return jsonResponse({ error: 'Failed to save extracted items' }, 500);
      }
      insertedItems = itemsData ?? [];

      // Regenerate summary in background for any topic that received new 'note' items
      const noteTopicIds = Array.from(
        new Set(
          validatedItems
            .map((it, idx) => (it.type === 'note' ? itemTopicIds[idx] : null))
            .filter((tid): tid is string => Boolean(tid))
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
        ).catch((e) => console.warn('Background topic summary error:', e));

        const edgeRuntime = (globalThis as unknown as {
          EdgeRuntime?: { waitUntil?: (p: Promise<unknown>) => void };
        }).EdgeRuntime;
        if (edgeRuntime?.waitUntil) {
          edgeRuntime.waitUntil(bgTask);
        }
      }
    }

    await supabase.from('events').insert({
      user_id: user.id,
      name: 'note_created',
      props: {
        note_id: noteRow.id,
        duration_sec: durationSec,
        item_count: insertedItems.length,
      },
    });

    return jsonResponse({
      has_speech: true,
      note_id: noteRow.id,
      note: noteRow,
      items: insertedItems,
    });
  } catch (err) {
    console.error('process-note error:', err);
    const detail = err instanceof Error ? err.message : String(err);
    return jsonResponse(
      { error: 'Unexpected error processing note', detail: detail.slice(0, 400) },
      500
    );
  }
});

function apiKeySafe(key: string): string {
  return key;
}
