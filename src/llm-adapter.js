// Pluggable LLM Streaming Adapter (OpenAI-compatible / Gemini / Ollama) with Barge-In AbortController
// Falls back deterministically to the safety-verified triage engine when no external LLM key is configured.

import { processVoiceTurn } from "./triage-engine.js";

export async function generateStreamingVoiceResponse({ session, userText, store, signal, onToken }) {
  // Always run deterministic safety + booking engine first so life-safety & tickets are 100% grounded
  const grounded = processVoiceTurn(session, userText, store);

  const apiKey = process.env.OPENAI_API_KEY || process.env.LLM_API_KEY || "";
  const baseUrl = (process.env.LLM_BASE_URL || "https://api.openai.com/v1").replace(/\/+$/, "");
  const model = process.env.LLM_MODEL || "gpt-4o-mini";

  // Never let an LLM rephrase LIFE_SAFETY directives — stream exact verified safety words immediately!
  if (!apiKey || grounded.shouldEnd || session.urgency === "LIFE_SAFETY") {
    await streamChunks(grounded.reply, signal, onToken);
    return grounded;
  }

  try {
    const resp = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        max_tokens: 110,
        temperature: 0.3,
        messages: [
          {
            role: "system",
            content: "You are a calm, concise 24/7 emergency home-services phone dispatcher speaking over Twilio ConversationRelay. Keep replies under 2 short spoken sentences, no markdown, no bullets. Preserve every exact ticket ID, dollar fee, and time window from the verified tool output.",
          },
          {
            role: "user",
            content: `Caller said: "${userText}"\nVerified dispatch response to convey naturally: "${grounded.reply}"`,
          },
        ],
      }),
      signal,
    });

    if (resp.ok) {
      const json = await resp.json();
      const spoken = json?.choices?.[0]?.message?.content?.trim();
      if (spoken) {
        await streamChunks(spoken, signal, onToken);
        return { ...grounded, reply: spoken };
      }
    }
  } catch (err) {
    if (err.name === "AbortError") {
      return { ...grounded, aborted: true };
    }
  }

  await streamChunks(grounded.reply, signal, onToken);
  return grounded;
}

async function streamChunks(text, signal, onToken) {
  const words = String(text || "").split(/(\s+)/).filter(Boolean);
  for (let i = 0; i < words.length; i += 3) {
    if (signal?.aborted) {
      return;
    }
    const chunk = words.slice(i, i + 3).join("");
    const isLast = i + 3 >= words.length;
    onToken(chunk, isLast);
  }
}
