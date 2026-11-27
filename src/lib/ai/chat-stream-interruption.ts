export class ChatStreamInterrupted extends Error {
  constructor(reason: "output-limit" | "missing-finish") {
    super(reason === "output-limit" ? "Chat provider reached its output-token limit." : "Chat provider stream ended without a finish event.");
    this.name = "ChatStreamInterrupted";
  }
}
