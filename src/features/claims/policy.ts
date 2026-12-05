import { REPORT_UUID } from "@/features/reports/policy";

export const CLAIM_ANSWER_MIN_LENGTH = 10;
export const CLAIM_TEXT_MAX_LENGTH = 1500;

const claimTextMax = new Intl.NumberFormat("en-SG").format(CLAIM_TEXT_MAX_LENGTH);
const claimAnswerRange = `${CLAIM_ANSWER_MIN_LENGTH} to ${claimTextMax} characters`;

export class ClaimError extends Error {}
export type ClaimInput = { requestId: string; reportId: string; identifyingDetail: string; circumstances: string; additionalContext: string; attachments: string[]; confirmed: boolean };
export function validateClaim(raw: ClaimInput): ClaimInput {
  const input = { ...raw, identifyingDetail: raw.identifyingDetail.trim(), circumstances: raw.circumstances.trim(), additionalContext: raw.additionalContext.trim() };
  if (!REPORT_UUID.test(input.requestId) || !REPORT_UUID.test(input.reportId)) throw new ClaimError("This item is unavailable for claims.");
  if (input.identifyingDetail.length < CLAIM_ANSWER_MIN_LENGTH || input.identifyingDetail.length > CLAIM_TEXT_MAX_LENGTH) throw new ClaimError(`Describe an identifying detail in ${claimAnswerRange}.`);
  if (input.circumstances.length < CLAIM_ANSWER_MIN_LENGTH || input.circumstances.length > CLAIM_TEXT_MAX_LENGTH) throw new ClaimError(`Describe when and where you last had the item in ${claimAnswerRange}.`);
  if (input.additionalContext.length > CLAIM_TEXT_MAX_LENGTH) throw new ClaimError(`Keep additional context within ${claimTextMax} characters.`);
  if (!input.confirmed) throw new ClaimError("Confirm that your information is accurate and the item belongs to you.");
  if (input.attachments.length > 5 || new Set(input.attachments).size !== input.attachments.length || input.attachments.some((id) => !REPORT_UUID.test(id))) throw new ClaimError("Choose up to five different proof attachments.");
  return input;
}
export function claimPath(id: string) { return `/claims/${encodeURIComponent(id)}`; }
export function safeClaimPath(value: unknown): string | null {
  return typeof value === "string" && /^\/claims\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value) ? value : null;
}
