/** Why the AI handed a chat to staff, in words (the database stores the code). */
const REASONS: Record<string, string> = {
  COMPLAINT: "complaint · review the issue before replying",
  REFUND: "refund request · check the policy",
  DISCOUNT: "special pricing request",
  HUMAN_REQUEST: "customer requested a person",
  MISSING_INFO: "information missing · verify the answer",
  STUDENT_CHANGED: "check the student name and age",
  AGENT_REQUEST: "asked for a person, or the AI could not answer",
  EXISTING_STUDENT: "existing student",
  UNSUPPORTED_MEDIA: "voice message, video or file",
  CLASS_STARTED: "the class has already started",
  AI_UNAVAILABLE: "the AI was unavailable",
  AI_INVALID_OUTPUT: "the AI answer failed the server checks twice",
  AI_BUDGET: "daily AI reply limit reached",
  COACH_CONTACT: "coach number",
};

export function handoffReasonText(code: string): string {
  return REASONS[code] ?? code.toLowerCase().replaceAll("_", " ");
}
