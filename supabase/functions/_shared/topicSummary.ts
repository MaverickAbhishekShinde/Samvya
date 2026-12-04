import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { callGeminiGenerateContent } from './gemini.ts';

const SUMMARY_INSTRUCTION =
  "You summarize what a learner understands so far about a topic. Write 3 to 4 short lines using ONLY the learner's own note statements provided below, keeping their wording and perspective. Never add outside facts, never correct them, never invent details. Return plain text only (no headings, no bullets, no markdown).";

export async function regenerateTopicSummary(params: {
  supabase: SupabaseClient;
  apiKey: string;
  model: string;
  topicId: string;
  userId: string;
}): Promise<string | null> {
  const { supabase, apiKey, model, topicId, userId } = params;

  const { data: noteItems, error } = await supabase
    .from('items')
    .select('text, created_at')
    .eq('user_id', userId)
    .eq('topic_id', topicId)
    .eq('type', 'note')
    .neq('status', 'superseded')
    .order('created_at', { ascending: true })
    .limit(40);

  if (error) {
    console.error('regenerateTopicSummary fetch error:', error);
    return null;
  }

  if (!noteItems || noteItems.length === 0) {
    await supabase
      .from('topics')
      .update({ summary: null, summary_updated_at: null })
      .eq('id', topicId)
      .eq('user_id', userId);
    return null;
  }

  const statements = noteItems.map((it, i) => `${i + 1}. ${it.text}`).join('\n');
  const tStart = Date.now();

  const geminiRes = await callGeminiGenerateContent({
    apiKey,
    primaryModel: model,
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: SUMMARY_INSTRUCTION }] },
      contents: [
        {
          role: 'user',
          parts: [{ text: `Learner's notes:\n${statements}` }],
        },
      ],
      generationConfig: {
        temperature: 0.1,
        thinkingConfig: { thinkingLevel: 'LOW' },
      },
    }),
  });

  if (!geminiRes.ok) {
    console.error('regenerateTopicSummary Gemini error:', geminiRes.status);
    return null;
  }

  const data = await geminiRes.json();
  const summaryText = data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim() ?? null;
  console.log(
    `summarize-topic timing: ${Date.now() - tStart}ms topic=${topicId} notes=${noteItems.length}`
  );

  if (summaryText) {
    await supabase
      .from('topics')
      .update({
        summary: summaryText,
        summary_updated_at: new Date().toISOString(),
      })
      .eq('id', topicId)
      .eq('user_id', userId);
  }

  return summaryText;
}
