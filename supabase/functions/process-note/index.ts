import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { callGeminiGenerateContent } from '../_shared/gemini.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const SYSTEM_INSTRUCTION =
  "You turn a learner's spoken ramble into a faithful written note. The speaker uses English, Hinglish, or both. Write Hinglish in Roman script exactly as spoken; never translate. Never add facts, never correct the speaker, never summarize away detail. Remove only fillers, false starts and repetition. Then extract items the speaker actually expressed: things they learned, things they don't understand, things they want to learn later. For each item copy a supporting sentence verbatim from your clean text. If a time for a reminder was spoken, resolve it using the provided current datetime and timezone. If nothing is learnable, return an empty items list. Return only JSON matching the schema.";

const RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    has_speech: { type: 'BOOLEAN' },
    raw_transcript: { type: 'STRING' },
    clean_text: { type: 'STRING' },
    title: { type: 'STRING' },
    items: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          type: { type: 'STRING', enum: ['learned', 'question', 'to_learn'] },
          text: { type: 'STRING' },
          source_quote: { type: 'STRING' },
          reminder_at: { type: 'STRING', nullable: true },
        },
        required: ['type', 'text', 'source_quote'],
      },
    },
  },
  required: ['has_speech', 'raw_transcript', 'clean_text', 'title', 'items'],
};

interface ExtractedItem {
  type: 'learned' | 'question' | 'to_learn';
  text: string;
  source_quote: string | null;
  reminder_at?: string | null;
}

interface GeminiNoteResult {
  has_speech: boolean;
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
          (item.type === 'question' || item.type === 'to_learn') &&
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
    console.log(`process-note timings: gemini=${geminiMs}ms embed=${embedMs}ms items=${validatedItems.length}`);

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
        embedding: JSON.stringify(embeddings[index]),
      }));

      const { data: itemsData, error: itemsError } = await supabase
        .from('items')
        .insert(itemRows)
        .select('id, note_id, user_id, type, text, source_quote, status, reminder_at, edited_by_user, created_at');

      if (itemsError) {
        console.error('Items insert error:', itemsError);
        return jsonResponse({ error: 'Failed to save extracted items' }, 500);
      }
      insertedItems = itemsData ?? [];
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
