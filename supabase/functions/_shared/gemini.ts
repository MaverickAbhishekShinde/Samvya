export async function callGeminiGenerateContent(params: {
  apiKey: string;
  primaryModel: string;
  body: string;
  timeoutMs?: number;
}): Promise<Response> {
  const timeoutMs = params.timeoutMs ?? 10000;
  const candidates = Array.from(
    new Set([
      params.primaryModel,
      'gemini-3.6-flash',
      'gemini-flash-lite-latest',
    ])
  );

  let lastResponse: Response | null = null;

  for (const model of candidates) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${params.apiKey}`;
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: params.body,
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (res.ok) {
        return res;
      }

      lastResponse = res;
      // Retry next model only on transient overload, rate-limit, or unavailable model ID
      if (res.status !== 503 && res.status !== 429 && res.status !== 404) {
        return res;
      }
      console.warn(`Gemini model ${model} returned ${res.status}, trying fallback...`);
    } catch (err) {
      console.warn(`Gemini model ${model} timed out or failed:`, err);
    }
  }

  if (!lastResponse) {
    return new Response(
      JSON.stringify({ error: { message: 'All Gemini models timed out' } }),
      { status: 504, headers: { 'Content-Type': 'application/json' } }
    );
  }
  return lastResponse;
}
