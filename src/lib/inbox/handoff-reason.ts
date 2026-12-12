/** Why the AI handed a chat to staff, in words (the database stores the code). */
const REASONS: Record<string, string> = {
  AGENT_REQUEST: "asked for a person, or the AI could not answer",
  EXISTING_STUDENT: "existing student",
  UNSUPPORTED_MEDIA: "voice message, video or file",
  CLASS_STARTED: "the class has already started",
  AI_UNAVAILABLE: "the AI was unavailable",
  AI_BUDGET: "daily AI reply limit reached",
  COACH_CONTACT: "coach number",
};

export function handoffReasonText(code: string): string {
  return REASONS[code] ?? code.toLowerCase().replaceAll("_", " ");
}
