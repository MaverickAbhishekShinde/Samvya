import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { callGeminiGenerateContent } from '../_shared/gemini.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const SYSTEM_INSTRUCTION =
  'Transcribe the spoken audio faithfully as plain text. The speaker uses English, Hinglish, or both. Write Hinglish in Roman script exactly as spoken; never translate and never use Devanagari. Remove only obvious filler stutters. If there is no intelligible speech, return an empty string. Return plain text only.';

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
    const audioBase64 = body?.audio_base64 as string | undefined;
    const mimeType = (body?.mime_type as string | undefined) || 'audio/mp4';

    if (!audioBase64) {
      return jsonResponse({ error: 'Missing audio data' }, 400);
    }

    const tStart = Date.now();
    const geminiRes = await callGeminiGenerateContent({
      apiKey: geminiApiKey,
      primaryModel: geminiModel,
      timeoutMs: 15000,
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: SYSTEM_INSTRUCTION }] },
        contents: [
          {
            role: 'user',
            parts: [
              {
                inlineData: {
                  mimeType,
                  data: audioBase64,
                },
              },
              { text: 'Transcribe this.' },
            ],
          },
        ],
        generationConfig: {
          temperature: 0.1,
          thinkingConfig: { thinkingLevel: 'LOW' },
        },
      }),
    });

    if (!geminiRes.ok) {
      const errText = await geminiRes.text();
      console.error('transcribe Gemini error:', geminiRes.status, errText);
      return jsonResponse({ error: 'Could not transcribe audio' }, 502);
    }

    const data = await geminiRes.json();
    const transcript = data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim() ?? '';
    console.log(`transcribe timing: ${Date.now() - tStart}ms`);

    return jsonResponse({ transcript });
  } catch (err) {
    console.error('transcribe error:', err);
    return jsonResponse({ error: 'Could not transcribe audio' }, 500);
  }
});
