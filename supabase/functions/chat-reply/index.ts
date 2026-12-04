import { createClient, type SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { callGeminiGenerateContent } from '../_shared/gemini.ts';
import { getScopedChatContext } from '../_shared/learnerContext.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const BASE_SYSTEM_INSTRUCTION =
  "You are a calm, clear learning tutor for Samvya. Reply in the language the learner used (English, or Hinglish in Roman script); never switch to Devanagari. Use simple words, one small concrete example, and short paragraphs. No headings, no bullet spam, no emojis, no exclamation marks. Clearly separate the learner's own words from general knowledge: when using their earlier statements, say so (for example, 'In your note from 12 Nov, you wrote…') and include those item IDs in used_item_ids. Never attribute to the learner something they did not say. Gently correct factual mistakes as a question or soft framing, never as a judgment, and never use the words 'wrong', 'mistake', or 'contradict'. If unsure or outside what you can answer reliably, say so plainly. End with at most one gentle follow-up question, and only when it helps. Do not invent links, book titles, or sources. If the learner is in home scope and clearly commits to talking about a specific topic (for example 'let us start with biryani' or 'talk about thermodynamics'), return focus_topic_id (if an existing topic clearly fits) or focus_topic_name (a short 1 to 3 word subject name, never an action); never return a focus topic on a passing mention. Return only JSON matching the schema.";

const VOICE_MODE_ADDENDUM =
  ' VOICE MODE RULES: reply in at most 3 short sentences; when listing items, name at most 3 then ask if the learner wants more; do not read dates or counts unless asked; no headings or lists.';

const ROLLING_SUMMARY_INSTRUCTION =
  'Summarize what has been discussed in this conversation in 3 to 4 short lines. Be neutral and objective. Never write in first person and never summarize in the learner\'s name (for example, write "Discussed entropy and heat flow..." rather than "I learned..."). Return plain text only.';

const RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    reply: { type: 'STRING' },
    used_item_ids: {
      type: 'ARRAY',
      items: { type: 'STRING' },
    },
    title: { type: 'STRING', nullable: true },
    focus_topic_id: { type: 'STRING', nullable: true },
    focus_topic_name: { type: 'STRING', nullable: true },
  },
  required: ['reply', 'used_item_ids'],
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

function formatShortDate(isoDate: string): string {
  const date = new Date(isoDate);
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${date.getDate()} ${months[date.getMonth()]}`;
}

async function updateRollingSummary(params: {
  supabase: SupabaseClient;
  apiKey: string;
  model: string;
  conversationId: string;
  previousSummary: string | null;
}) {
  const { supabase, apiKey, model, conversationId, previousSummary } = params;
  const { data: recentMsgs } = await supabase
    .from('messages')
    .select('role, content')
    .eq('conversation_id', conversationId)
    .order('created_at', { ascending: false })
    .limit(12);

  const ordered = (recentMsgs ?? []).reverse();
  if (ordered.length === 0) return;

  const res = await callGeminiGenerateContent({
    apiKey,
    primaryModel: model,
    timeoutMs: 15000,
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: ROLLING_SUMMARY_INSTRUCTION }] },
      contents: [
        {
          role: 'user',
          parts: [
            {
              text: JSON.stringify({
                previous_summary: previousSummary,
                recent_messages: ordered,
              }),
            },
          ],
        },
      ],
      generationConfig: {
        temperature: 0.1,
        thinkingConfig: { thinkingLevel: 'LOW' },
      },
    }),
  });

  if (!res.ok) return;
  const data = await res.json();
  const summaryText = data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
  if (summaryText) {
    await supabase
      .from('conversations')
      .update({ summary: summaryText })
      .eq('id', conversationId);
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
    const conversationId = body?.conversation_id as string | undefined;
    const userMessage = (body?.message as string | undefined)?.trim();
    const skipSaveUser = Boolean(body?.skip_save_user);
    const mode = body?.mode === 'voice' ? 'voice' : 'text';

    if (!conversationId || !userMessage) {
      return jsonResponse({ error: 'Missing conversation_id or message' }, 400);
    }

    const { data: conversation, error: convError } = await supabase
      .from('conversations')
      .select('id, user_id, scope_type, scope_id, title, summary')
      .eq('id', conversationId)
      .eq('user_id', user.id)
      .maybeSingle();

    if (convError || !conversation) {
      return jsonResponse({ error: 'Conversation not found' }, 404);
    }

    // 1. Save user message (unless retrying an already-saved user message)
    if (!skipSaveUser) {
      const { error: msgInsertErr } = await supabase.from('messages').insert({
        conversation_id: conversationId,
        user_id: user.id,
        role: 'user',
        content: userMessage,
        sources: [],
      });
      if (msgInsertErr) {
        return jsonResponse({ error: 'Failed to save message' }, 500);
      }

      await supabase.from('events').insert({
        user_id: user.id,
        name: 'message_sent',
        props: {
          conversation_id: conversationId,
          scope_type: conversation.scope_type,
          mode,
        },
      });
    }

    // 2. Build scoped context + last 10 messages + existing topics (for home handoff)
    const tStart = Date.now();
    const [context, historyRes, topicsRes] = await Promise.all([
      getScopedChatContext({
        supabase,
        apiKey: geminiApiKey,
        embedModel,
        embedDim,
        userId: user.id,
        scopeType: conversation.scope_type,
        scopeId: conversation.scope_id,
        queryText: userMessage,
      }),
      supabase
        .from('messages')
        .select('role, content', { count: 'exact' })
        .eq('conversation_id', conversationId)
        .order('created_at', { ascending: false })
        .limit(10),
      conversation.scope_type === 'home'
        ? supabase.from('topics').select('id, name').eq('user_id', user.id)
        : Promise.resolve({ data: [] as Array<{ id: string; name: string }> }),
    ]);
    const contextMs = Date.now() - tStart;

    const history = (historyRes.data ?? []).reverse();
    const totalMessagesBeforeReply = historyRes.count ?? history.length;
    const isFirstExchange = !conversation.title && history.length <= 1;
    const existingTopics = (topicsRes.data ?? []) as Array<{ id: string; name: string }>;

    const promptPayload = {
      mode,
      scope: {
        type: conversation.scope_type,
        label: context.scopeLabel,
        summary: context.scopeSummary,
      },
      existing_topics: conversation.scope_type === 'home' ? existingTopics : undefined,
      conversation_summary: conversation.summary ?? undefined,
      learner_items: context.items.map((it) => ({
        id: it.id,
        type: it.type,
        text: it.text,
        date: formatShortDate(it.note_recorded_at),
        note_title: it.note_title,
      })),
      recent_messages: history,
      user_message: userMessage,
      generate_title: isFirstExchange,
    };

    const systemInstruction =
      mode === 'voice'
        ? BASE_SYSTEM_INSTRUCTION + VOICE_MODE_ADDENDUM
        : BASE_SYSTEM_INSTRUCTION;

    // 3. Call Gemini once (30s timeout)
    const tGemini = Date.now();
    const geminiRes = await callGeminiGenerateContent({
      apiKey: geminiApiKey,
      primaryModel: geminiModel,
      timeoutMs: 30000,
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemInstruction }] },
        contents: [
          {
            role: 'user',
            parts: [{ text: JSON.stringify(promptPayload) }],
          },
        ],
        generationConfig: {
          responseMimeType: 'application/json',
          responseSchema: RESPONSE_SCHEMA,
          temperature: 0.2,
          thinkingConfig: { thinkingLevel: 'LOW' },
        },
      }),
    });
    const geminiMs = Date.now() - tGemini;

    if (!geminiRes.ok) {
      const errText = await geminiRes.text();
      console.error('chat-reply Gemini error:', geminiRes.status, errText);
      return jsonResponse({ error: "Couldn't answer. Try again" }, 502);
    }

    const geminiData = await geminiRes.json();
    const rawJsonText = geminiData?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawJsonText) {
      return jsonResponse({ error: "Couldn't answer. Try again" }, 502);
    }

    const parsed = JSON.parse(rawJsonText) as {
      reply: string;
      used_item_ids: string[];
      title?: string | null;
      focus_topic_id?: string | null;
      focus_topic_name?: string | null;
    };

    const itemById = new Map(context.items.map((it) => [it.id, it]));
    const sources = (parsed.used_item_ids ?? [])
      .map((id) => itemById.get(id))
      .filter((it): it is NonNullable<typeof it> => Boolean(it))
      .slice(0, 5)
      .map((it) => ({
        item_id: it.id,
        note_id: it.note_id,
        quote: it.text,
        date: formatShortDate(it.note_recorded_at),
      }));

    // Handle Topic Handoff if learner committed to a topic in home scope
    let focusTopic: { id: string; name: string } | null = null;
    if (conversation.scope_type === 'home') {
      const topicById = new Map(existingTopics.map((t) => [t.id, t]));
      const topicByLower = new Map(
        existingTopics.map((t) => [t.name.trim().toLowerCase(), t])
      );

      if (parsed.focus_topic_id && topicById.has(parsed.focus_topic_id)) {
        focusTopic = topicById.get(parsed.focus_topic_id)!;
      } else if (parsed.focus_topic_name?.trim()) {
        const cleanName = parsed.focus_topic_name
          .trim()
          .split(/\s+/)
          .filter(Boolean)
          .slice(0, 3)
          .join(' ');
        if (cleanName) {
          const existing = topicByLower.get(cleanName.toLowerCase());
          if (existing) {
            focusTopic = existing;
          } else {
            const { data: created } = await supabase
              .from('topics')
              .insert({
                user_id: user.id,
                name: cleanName,
                last_activity_at: new Date().toISOString(),
              })
              .select('id, name')
              .single();
            if (created) {
              focusTopic = created as { id: string; name: string };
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

    // 4. Save assistant message
    const { data: savedMsg, error: saveErr } = await supabase
      .from('messages')
      .insert({
        conversation_id: conversationId,
        user_id: user.id,
        role: 'assistant',
        content: parsed.reply.trim(),
        sources,
      })
      .select()
      .single();

    if (saveErr || !savedMsg) {
      return jsonResponse({ error: 'Failed to save reply' }, 500);
    }

    const convPatch: Record<string, string> = {
      updated_at: new Date().toISOString(),
    };
    if (isFirstExchange && parsed.title?.trim()) {
      convPatch.title = parsed.title
        .trim()
        .replace(/^["'“”]+|["'“”]+$/g, '')
        .split(/\s+/)
        .slice(0, 5)
        .join(' ');
    }
    if (focusTopic) {
      convPatch.scope_type = 'topic';
      convPatch.scope_id = focusTopic.id;
      await supabase
        .from('topics')
        .update({ last_activity_at: new Date().toISOString() })
        .eq('id', focusTopic.id);
    }

    await supabase
      .from('conversations')
      .update(convPatch)
      .eq('id', conversationId);

    // 5. Rolling summary when conversation passes 10 messages (and every 10 after)
    const totalAfterReply = totalMessagesBeforeReply + 1;
    if (totalAfterReply >= 10 && (totalAfterReply % 10 === 0 || !conversation.summary)) {
      const bgTask = updateRollingSummary({
        supabase,
        apiKey: geminiApiKey,
        model: geminiModel,
        conversationId,
        previousSummary: conversation.summary ?? null,
      }).catch((e) => console.warn('Rolling summary error:', e));

      const edgeRuntime = (globalThis as unknown as {
        EdgeRuntime?: { waitUntil?: (p: Promise<unknown>) => void };
      }).EdgeRuntime;
      if (edgeRuntime?.waitUntil) {
        edgeRuntime.waitUntil(bgTask);
      }
    }

    console.log(
      `chat-reply timings: mode=${mode} context=${contextMs}ms gemini=${geminiMs}ms total=${Date.now() - tStart}ms items=${context.items.length}`
    );

    return jsonResponse({
      message: savedMsg,
      title: convPatch.title ?? conversation.title,
      used_notes: context.usedNotes,
      focus_topic: focusTopic,
    });
  } catch (err) {
    console.error('chat-reply error:', err);
    return jsonResponse({ error: "Couldn't answer. Try again" }, 500);
  }
});
