"use client";

import { useActionState, useEffect, useId, useState } from "react";
import { useRouter } from "next/navigation";
import { AttachmentForm } from "@/features/media/attachment-form";
import { loadPostAttachments, type AttachmentAccess } from "@/features/media/actions";
import { toast } from "@/components/toasts";
import { submitClaim } from "./actions";
import { CLAIM_ANSWER_MIN_LENGTH, CLAIM_TEXT_MAX_LENGTH } from "./policy";
import type { ClaimRevision } from "@/lib/claims/service";

const maxLengthLabel = new Intl.NumberFormat("en-SG").format(CLAIM_TEXT_MAX_LENGTH);
const requiredLengthLabel = `${CLAIM_ANSWER_MIN_LENGTH}–${maxLengthLabel} characters`;

export function ClaimForm({ reportId, preview, revision }: { reportId: string; preview: boolean; revision?: ClaimRevision }) {
  const router = useRouter();
  const formId = useId();
  const [requestId] = useState(() => crypto.randomUUID());
  const [values, setValues] = useState({ identifyingDetail: revision?.identifyingDetail ?? "", circumstances: revision?.circumstances ?? "", additionalContext: revision?.additionalContext ?? "" });
  const [confirmed, setConfirmed] = useState(false);
  const [selected, setSelected] = useState<string[]>(revision?.attachments ?? []);
  const [uploading, setUploading] = useState(false);
  const [access, setAccess] = useState<AttachmentAccess | null>(null);
  async function reload() { try { setAccess(await loadPostAttachments()); } catch { setAccess({ status: "unavailable", message: "Proof uploads are temporarily unavailable. Your written answers can still be submitted." }); } }
  useEffect(() => {
    if (preview) return;
    let active = true;
    loadPostAttachments().then((value) => { if (active) setAccess(value); }, () => { if (active) setAccess({ status: "unavailable", message: "Proof uploads are temporarily unavailable." }); });
    return () => { active = false; };
  }, [preview]);
  const [result, action, pending] = useActionState(async (_previous: { success: boolean; message: string }, data: FormData) => {
    if (Number(data.get("pendingAttachments")) > 0) return { success: false, message: "Upload or remove your selected proof files before submitting." };
    if (preview) return { success: true, message: "Preview complete. No claim or proof was saved or sent. Open a live found-item report to make a real claim." };
    let response;
    try { response = await submitClaim(data); } catch { response = { success: false, message: "We couldn’t reach claim services. Your answers are still here; please try again." }; }
    if (response.success) { toast.success(response.message); router.refresh(); }
    else toast.error(response.message);
    return response;
  }, { success: false, message: "" });
  function update(field: keyof typeof values, value: string) { setValues((current) => ({ ...current, [field]: value })); }
  function selectAttachment(id: string, include: boolean) {
    setSelected((current) => include ? [...new Set([...current, id])] : current.filter((value) => value !== id));
  }
  return (
    <form action={action} className="claim-form report-form">
      <input type="hidden" name="requestId" value={requestId} /><input type="hidden" name="reportId" value={reportId} />
      {revision && <><input type="hidden" name="claimId" value={revision.claimId} /><input type="hidden" name="rejectionId" value={revision.rejectionId ?? ""} /></>}
      {selected.map((id) => <input key={id} type="hidden" name="attachments" value={id} />)}
      <fieldset disabled={pending || result.success}>
        <legend className="sr-only">Ownership proof</legend>
        <h2 className="claim-form-heading">{revision ? "Revise ownership answers" : "Ownership questions"}</h2>
        <div className="report-field">
          <label htmlFor={`${formId}-detail`}>Describe a unique identifying detail <span className="claim-field-annotation">(required)</span></label>
          <p className="report-hint" id={`${formId}-detail-hint`}>{requiredLengthLabel}</p>
          <textarea id={`${formId}-detail`} name="identifyingDetail" aria-describedby={`${formId}-detail-hint`}
            required minLength={CLAIM_ANSWER_MIN_LENGTH} maxLength={CLAIM_TEXT_MAX_LENGTH} rows={4}
            value={values.identifyingDetail} onChange={(event) => update("identifyingDetail", event.target.value)}
            placeholder="A specific mark, engraving, sticker, or detail not visible in the listing…" />
        </div>
        <div className="report-field">
          <label htmlFor={`${formId}-circumstances`}>When and where did you last have this item? <span className="claim-field-annotation">(required)</span></label>
          <p className="report-hint" id={`${formId}-circumstances-hint`}>{requiredLengthLabel}</p>
          <textarea id={`${formId}-circumstances`} name="circumstances" aria-describedby={`${formId}-circumstances-hint`}
            required minLength={CLAIM_ANSWER_MIN_LENGTH} maxLength={CLAIM_TEXT_MAX_LENGTH} rows={4}
            value={values.circumstances} onChange={(event) => update("circumstances", event.target.value)}
            placeholder="Include the place, approximate date, and anything only the owner would know." />
        </div>
        <div className="report-field">
          <label htmlFor={`${formId}-context`}>Additional proof or context <span className="claim-field-annotation">(optional)</span></label>
          <p className="report-hint" id={`${formId}-context-hint`}>Up to {maxLengthLabel} characters</p>
          <textarea id={`${formId}-context`} name="additionalContext" aria-describedby={`${formId}-context-hint`}
            maxLength={CLAIM_TEXT_MAX_LENGTH} rows={3} value={values.additionalContext}
            onChange={(event) => update("additionalContext", event.target.value)}
            placeholder="Purchase details or other information that supports your claim." />
        </div>
        {revision && revision.attachments.length > 0 && <fieldset className="claim-saved-proof">
          <legend>Previously submitted proof</legend>
          <p className="report-hint">Uncheck any file you want to leave out. You can include up to five files total.</p>
          {revision.attachments.map((id, index) => <div key={id}>
            <label><input type="checkbox" checked={selected.includes(id)} onChange={(event) => selectAttachment(id, event.target.checked)} /> Keep proof file {index + 1}</label>
            {selected.includes(id) && <a href={`/api/case-media/own-claim/${revision.claimId}/${id}`} target="_blank" rel="noreferrer">View file {index + 1}</a>}
          </div>)}
        </fieldset>}
        {preview ? <div className="claim-preview-upload"><p>Proof attachment <span>(optional)</span></p><div className="media-dropzone">Photos or videos can be uploaded for a live claim.<p>This example does not collect proof files.</p></div></div> : access?.status === "ready" ? <AttachmentForm files={access.files} selected={selected} onSelect={selectAttachment} onChanged={reload} onBusyChange={setUploading} disabled={pending} label="Proof photos & video" includeLabel="Include in claim" /> : <p className="report-hint" role="status">{!access ? "Checking proof uploads…" : access.status === "unavailable" ? access.message : "Sign in with a verified account to add proof files."}</p>}
        <label className="claim-confirmation"><input name="confirmed" type="checkbox" required checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} /><span>I confirm these details are accurate and I am the rightful owner of this item.</span></label>
        <div className="claim-privacy"><strong>Your proof stays private.</strong><p>Only you and authorized staff may access your answers and proof. The finder does not receive your evidence. Staff review every claim; a match does not prove ownership.</p></div>
        <button type="submit" className="button button-yellow claim-submit" disabled={uploading}>{pending ? "Submitting…" : preview ? "Preview claim submission" : revision ? "Resubmit claim for review" : "Submit claim for review"}<span aria-hidden="true">↗</span></button>
      </fieldset>
      {result.message && <p className={result.success ? "claim-success" : "report-error"} role={result.success ? "status" : "alert"}>{result.message}</p>}
    </form>
  );
}
