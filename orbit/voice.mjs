// Voice unwrapping. The Codex realtime-voice bridge posts each utterance as a
// UserPromptSubmit whose text is a <realtime_delegation> envelope. Code owns
// this known rule; no model is needed to see that Nathan spoke.
const ENVELOPE = /<realtime_delegation>/i;
const tag = (s, name) => {
  const m = s.match(new RegExp(`<${name}>([\\s\\S]*?)<\\/${name}>`, "i"));
  return m ? m[1].trim() : null;
};

export function isVoiceEnvelope(text) {
  return typeof text === "string" && ENVELOPE.test(text);
}

// Returns { human: string|null, assistant: string[] , source: string|null } or null.
export function unwrapVoice(text) {
  if (!isVoiceEnvelope(text)) return null;
  const input = tag(text, "input");
  const delta = tag(text, "transcript_delta") || "";
  // transcript_delta is "assistant: ... user: ..." fragments; keep assistant lines.
  const assistant = [];
  for (const m of delta.matchAll(/assistant:\s*([\s\S]*?)(?=\s*(?:user|assistant):|$)/gi)) {
    const t = m[1].trim();
    if (t) assistant.push(t);
  }
  return { human: input && input.length ? input : null, assistant, source: tag(text, "source") };
}

// codex-voice:<callId>:<taskId> sessions are the call's handoff; they belong to the task.
export function voiceTaskOf(clientSessionId) {
  if (typeof clientSessionId !== "string" || !clientSessionId.startsWith("codex-voice:")) return null;
  const parts = clientSessionId.split(":");
  return parts.length >= 3 ? parts.slice(2).join(":") : null;
}
