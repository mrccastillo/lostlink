import type { ClientSession, Db, MongoClient } from "mongodb";
import { ClaimError, validateClaim, type ClaimInput } from "@/features/claims/policy";
import { REPORT_UUID } from "@/features/reports/policy";
import { transferTemporaryMedia } from "@/lib/media/transfer";

type Actor = { id: string; emailVerified: boolean };
type Item = { _id: string; ownerId: string; organization: string; type: string; title: string; category: string; location: string; occurredOn: string; moderation: string; lifecycle: string; claimRevision?: number };
type Claim = Omit<ClaimInput, "requestId" | "confirmed"> & { _id: string; claimantId: string; organization: "community"; status: "pending" | "approved" | "rejected" | "withdrawn" | "fulfilled" | "cancelled"; createdAt: Date; rejectionId?: string; lastResubmissionId?: string };
export type ClaimItem = { id: string; title: string; category: string; location: string; occurredOn: string; available: boolean };
export type ClaimSummary = { id: string; status: Claim["status"]; createdAt: string };
export type ClaimRevision = Pick<ClaimInput, "identifyingDetail" | "circumstances" | "additionalContext" | "attachments"> & { claimId: string; rejectionId?: string };
const activeStatuses = ["pending", "approved", "fulfilled"] as const;

export function createClaimService(db: Db, client: MongoClient) {
  const claims = db.collection<Claim>("claims");
  const reports = db.collection<Item>("reports");
  function authorize(actor: Actor | null): asserts actor is Actor { if (!actor?.emailVerified) throw new ClaimError("Sign in with a verified account to claim an item."); }
  async function guardSubmission(actor: Actor, reportId: string, session: ClientSession, now: Date) {
    // A write guards eligibility against simultaneous staff decisions and submissions.
    const eligible = await reports.updateOne({ _id: reportId, organization: "community", ownerId: { $ne: actor.id }, type: "found", moderation: "published", lifecycle: "open" }, { $inc: { claimRevision: 1 } }, { session });
    if (!eligible.matchedCount) throw new ClaimError("This item is unavailable for claims.");
    const counter = await db.collection<{ _id: string; count: number; expiresAt: Date }>("claim_limits").findOneAndUpdate({ _id: `${actor.id}:${Math.floor(now.getTime() / 3_600_000)}` }, { $inc: { count: 1 }, $setOnInsert: { expiresAt: new Date(now.getTime() + 7_200_000) } }, { upsert: true, returnDocument: "after", session });
    if (!counter || counter.count > 5) throw new ClaimError("You can submit five claims per hour. Please try again later.");
  }
  return {
    async list(actor: Actor | null) {
      authorize(actor);
      const records = await claims.find({ claimantId: actor.id, organization: "community" }, { projection: { _id: 1, reportId: 1, status: 1, createdAt: 1 } }).sort({ createdAt: -1, _id: -1 }).limit(50).toArray();
      return records.map((claim) => ({ id: claim._id, reportId: claim.reportId, status: claim.status, createdAt: claim.createdAt.toISOString() }));
    },
    async load(actor: Actor | null, reportId: string): Promise<{ item: ClaimItem; claim: ClaimSummary | null; revision: ClaimRevision | null } | null> {
      authorize(actor);
      const item = await reports.findOne({ _id: reportId, organization: "community", type: "found", moderation: "published", ownerId: { $ne: actor.id } }, { projection: { title: 1, category: 1, location: 1, occurredOn: 1, lifecycle: 1 } });
      if (!item) return null;
      const scope = { reportId, claimantId: actor.id, organization: "community" } as const;
      const claim = await claims.findOne({ ...scope, status: { $in: activeStatuses } }, { projection: { status: 1, createdAt: 1 } })
        ?? await claims.findOne(scope, { sort: { createdAt: -1, _id: -1 }, projection: { status: 1, createdAt: 1, rejectionId: 1, identifyingDetail: 1, circumstances: 1, additionalContext: 1, attachments: 1 } });
      const revision = item.lifecycle === "open" && claim?.status === "rejected" ? {
        claimId: claim._id, rejectionId: claim.rejectionId, identifyingDetail: claim.identifyingDetail,
        circumstances: claim.circumstances, additionalContext: claim.additionalContext, attachments: claim.attachments,
      } : null;
      return { item: { id: item._id, title: item.title, category: item.category, location: item.location, occurredOn: item.occurredOn, available: item.lifecycle === "open" }, claim: claim ? { id: claim._id, status: claim.status, createdAt: claim.createdAt.toISOString() } : null, revision };
    },
    async submit(actor: Actor | null, raw: ClaimInput) {
      authorize(actor);
      const input = validateClaim(raw);
      const session = client.startSession();
      try {
        await session.withTransaction(async () => {
          const existing = await claims.findOne({ _id: input.requestId }, { session });
          if (existing) {
            if (existing.claimantId !== actor.id || existing.reportId !== input.reportId) throw new ClaimError("Please reopen this item and try again.");
            return;
          }
          const now = new Date();
          await guardSubmission(actor, input.reportId, session, now);
          await claims.insertOne({ _id: input.requestId, reportId: input.reportId, claimantId: actor.id, organization: "community", identifyingDetail: input.identifyingDetail, circumstances: input.circumstances, additionalContext: input.additionalContext, attachments: input.attachments, status: "pending", createdAt: now }, { session });
          await transferTemporaryMedia(db, session, actor.id, input.attachments, { kind: "claim", id: input.requestId });
          await db.collection("audit_events").insertOne({ actorId: actor.id, organization: "community", action: "claim.submitted", entityId: input.requestId, createdAt: now }, { session });
        });
      } catch (error) {
        if (error instanceof Error && "code" in error && error.code === 11000) {
          const duplicate = await claims.findOne({ reportId: input.reportId, claimantId: actor.id, organization: "community", status: { $in: activeStatuses } });
          if (duplicate) return duplicate._id;
        }
        throw error;
      } finally { await session.endSession(); }
      return input.requestId;
    },
    async resubmit(actor: Actor | null, raw: ClaimInput, claimId: string, rejectionId?: string) {
      authorize(actor);
      const input = validateClaim(raw);
      if (!REPORT_UUID.test(claimId) || (rejectionId && !REPORT_UUID.test(rejectionId))) throw new ClaimError("Reopen your claim and try again.");
      const scope = { _id: claimId, reportId: input.reportId, claimantId: actor.id, organization: "community" } as const;
      const session = client.startSession();
      try {
        await session.withTransaction(async () => {
          const claim = await claims.findOne(scope, { session, projection: { status: 1, attachments: 1, rejectionId: 1, lastResubmissionId: 1 } });
          if (claim?.lastResubmissionId === input.requestId) return;
          if (claim?.status !== "rejected" || claim.rejectionId !== rejectionId)
            throw new ClaimError("This claim has changed. Reopen it to see its current status.");
          const now = new Date();
          await guardSubmission(actor, input.reportId, session, now);
          const newFiles = input.attachments.filter(id => !claim.attachments.includes(id));
          await transferTemporaryMedia(db, session, actor.id, newFiles, { kind: "claim", id: claimId });
          const updated = await claims.updateOne({ ...scope, status: "rejected" }, { $set: {
            status: "pending", identifyingDetail: input.identifyingDetail, circumstances: input.circumstances,
            additionalContext: input.additionalContext, attachments: input.attachments, lastResubmissionId: input.requestId,
          }, $unset: { rejectionId: "", decisionReason: "" } }, { session });
          if (!updated.matchedCount) throw new ClaimError("This claim has changed. Reopen it to see its current status.");
          await db.collection("audit_events").insertOne({ actorId: actor.id, organization: "community",
            action: "claim.resubmitted", entityId: claimId, claimId, reportId: input.reportId,
            from: "rejected", to: "pending", createdAt: now }, { session });
        });
      } catch (error) {
        if (error instanceof Error && "code" in error && error.code === 11000)
          throw new ClaimError("You already have an active claim for this item.");
        throw error;
      } finally { await session.endSession(); }
    },
  };
}

export async function ensureClaimSchemaV1(db: Db) {
  if (!(await db.listCollections({ name: "claims" }).hasNext())) {
    try { await db.createCollection("claims"); } catch (error) { if (!(error instanceof Error) || !("code" in error) || error.code !== 48) throw error; }
  }
  await db.command({ collMod: "claims", validator: { $jsonSchema: { bsonType: "object", required: ["_id", "reportId", "claimantId", "organization", "identifyingDetail", "circumstances", "additionalContext", "attachments", "status", "createdAt"], properties: {
    _id: { bsonType: "string" }, reportId: { bsonType: "string" }, claimantId: { bsonType: "string" }, organization: { enum: ["community"] }, identifyingDetail: { bsonType: "string", minLength: 10, maxLength: 1500 }, circumstances: { bsonType: "string", minLength: 10, maxLength: 1500 }, additionalContext: { bsonType: "string", maxLength: 1500 }, attachments: { bsonType: "array", maxItems: 5, uniqueItems: true, items: { bsonType: "string" } }, status: { enum: ["pending", "approved", "rejected", "withdrawn", "fulfilled", "cancelled"] }, createdAt: { bsonType: "date" },
  } } } });
  await Promise.all([
    claimsIndex(db),
    db.collection("claims").createIndex({ claimantId: 1, reportId: 1, createdAt: -1 }, { name: "claims_owner_v1" }),
    db.collection("claim_evidence").createIndex({ claimId: 1 }, { name: "claim_evidence_parent_v1" }),
    db.collection("claim_limits").createIndex({ expiresAt: 1 }, { name: "claim_rate_expiry_v1", expireAfterSeconds: 0 }),
  ]);
}
async function claimsIndex(db: Db) { await db.collection("claims").createIndex({ claimantId: 1, reportId: 1 }, { unique: true, name: "claims_active_unique_v1", partialFilterExpression: { status: { $in: activeStatuses } } }); }
