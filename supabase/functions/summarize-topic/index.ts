import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { regenerateTopicSummary } from '../_shared/topicSummary.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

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
    const topicId = body?.topic_id as string | undefined;
    if (!topicId) {
      return jsonResponse({ error: 'Missing topic_id' }, 400);
    }

    const summary = await regenerateTopicSummary({
      supabase,
      apiKey: geminiApiKey,
      model: geminiModel,
      topicId,
      userId: user.id,
    });

    return jsonResponse({ summary });
  } catch (err) {
    console.error('summarize-topic error:', err);
    return jsonResponse({ error: 'Failed to summarize topic' }, 500);
  }
});
