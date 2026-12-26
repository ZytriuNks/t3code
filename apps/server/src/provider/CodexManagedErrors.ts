export { classifyCodexManagedError } from "@t3tools/provider-core/server/failure";

/** Codex keeps a rejected audio input in its native thread, so every later turn there fails too. */
export function isCodexRejectedAudioInput(failure: { code: string | null; message: string }) {
  return (
    (failure.code === "badRequest" && failure.message.includes("The audio input is too long")) ||
    // Codex reports an oversized audio data URL with code "other".
    failure.message.includes(".audio_url': string too long") ||
    // Codex can list audio support for a model whose backend rejects it.
    failure.message.includes("Audio input is not supported by this model")
  );
}
