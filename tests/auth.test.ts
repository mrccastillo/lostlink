import assert from "node:assert/strict";
import { createPublicKey, randomBytes, randomUUID, verify } from "node:crypto";
import { test } from "node:test";
import { MongoClient } from "mongodb";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import { readAuthConfig, type AuthConfig } from "../src/lib/auth/config";
import {
  accountHome,
  canAccessAdmin,
  canPost,
  safeReturnPath,
} from "../src/lib/auth/policy";
import { ensureAuthIndexes } from "../src/lib/auth/indexes";
import { createAuth } from "../src/lib/auth/create-auth";
import { setAccountRole } from "../src/lib/auth/provision-role";
import { ensureAdminOverviewIndexesV3, readAdminOverview } from "../src/features/admin/overview";

test("configuration fails closed and redirects stay on known application routes", () => {
  assert.equal(readAuthConfig({}), null);
  const env = {
    MONGODB_URI: "mongodb://127.0.0.1:27017",
    BETTER_AUTH_SECRET: "x".repeat(48),
    BETTER_AUTH_URL: "http://localhost:3000",
    BREVO_API_KEY: "test-only",
    BREVO_SENDER_EMAIL: "auth@example.test",
  };
  assert.equal(readAuthConfig(env)?.emailSenderAddress, "auth@example.test");
  assert.equal(readAuthConfig({ ...env, BREVO_API_KEY: "" }), null);
  assert.equal(
    readAuthConfig({ ...env, BREVO_SENDER_EMAIL: "LostLink <auth@example.test>" }),
    null,
  );
  assert.equal(readAuthConfig({ ...env, BETTER_AUTH_SECRET: "short" }), null);
  assert.equal(
    readAuthConfig({ ...env, BETTER_AUTH_URL: "http://public.example" }),
    null,
  );
  assert.equal(
    readAuthConfig({ ...env, BETTER_AUTH_URL: "https://example.test/path" }),
    null,
  );
  for (const path of [
    "https://evil.test",
    "//evil.test",
    "/\\evil.test",
    "javascript:alert(1)",
    "/login",
    undefined,
    ["/"],
  ])
    assert.equal(safeReturnPath(path), "/discover");
  assert.equal(safeReturnPath("/"), "/discover");
  assert.equal(safeReturnPath("/discover"), "/discover");
  assert.equal(safeReturnPath("/discover?type=matches"), "/discover?type=matches");
  assert.equal(safeReturnPath("/discover?type=matches&next=https://evil.test"), "/discover");
  assert.equal(safeReturnPath("/post"), "/discover?compose=1");
  assert.equal(safeReturnPath("/discover?compose=1"), "/discover?compose=1");
  assert.equal(safeReturnPath("/discover?compose=1&next=https://evil.test"), "/discover");
  assert.equal(safeReturnPath("/claims"), "/claims");
  assert.equal(safeReturnPath("/my-posts"), "/my-posts");
  assert.equal(safeReturnPath("/admin"), "/admin");
  assert.equal(safeReturnPath("/admin/pickups"), "/admin/pickups");
  assert.equal(safeReturnPath("/admin/claims/../admin"), "/discover");
  assert.equal(safeReturnPath("/admin?next=https://evil.test"), "/discover");
  assert.equal(safeReturnPath("/my-posts?next=https://evil.test"), "/discover");
  assert.equal(safeReturnPath("/claims/12345678-1234-1234-1234-123456789abc"), "/claims/12345678-1234-1234-1234-123456789abc");
  assert.equal(safeReturnPath("/claims/12345678-1234-1234-1234-123456789abc?next=https://evil.test"), "/discover");
  assert.equal(safeReturnPath("/post?next=https://evil.test"), "/discover");
  assert.equal(canPost({ emailVerified: false }), false);
  assert.equal(canPost({ emailVerified: true }), true);
  const legacyMember = { emailVerified: true, membershipStatus: "pending" };
  assert.equal(canPost(legacyMember), true);
});

test(
  "MongoDB auth lifecycle and security boundaries",
  { timeout: 240_000 },
  async (t) => {
    const replicaSet = await MongoMemoryReplSet.create({
      replSet: { count: 1 },
    });
    const client = new MongoClient(replicaSet.getUri());
    try {
      await client.connect();
      const db = client.db("lostlink_auth_test");
      await ensureAuthIndexes(db);
      const config: AuthConfig = {
        mongoUri: replicaSet.getUri(),
        databaseName: db.databaseName,
        secret: randomBytes(32).toString("base64"),
        baseURL: "http://localhost:3000",
        emailApiKey: "test-only",
        emailSenderAddress: "auth@example.test",
      };
      const emails: { to: string; subject: string; text: string }[] = [];
      const auth = createAuth({
        db,
        client,
        config,
        sendEmail: async (email) => {
          emails.push(email);
        },
      });
      let requestId = 0;
      function request(
        path: string,
        body?: Record<string, unknown>,
        options: { cookie?: string; origin?: string; ip?: string } = {},
      ) {
        return auth.handler(
          new Request(`${config.baseURL}/api/auth${path}`, {
            method: body ? "POST" : "GET",
            headers: {
              "Content-Type": "application/json",
              Origin: options.origin ?? config.baseURL,
              "x-forwarded-for": options.ip ?? `192.0.2.${++requestId}`,
              ...(options.cookie ? { Cookie: options.cookie } : {}),
            },
            ...(body ? { body: JSON.stringify(body) } : {}),
          }),
        );
      }
      const password = "a-long-test-password-123";
      let cookie = "";
      const email = "member@school.test";

      await t.test(
        "signup stores a password hash and cannot self-assign privileges",
        async () => {
          const response = await request("/sign-up/email", {
            name: "Test Member",
            email,
            password,
            role: "admin",
            membershipStatus: "approved",
            emailVerified: true,
            callbackURL: "/login",
          });
          assert.equal(response.status, 200, await response.text());
          const user = await db.collection("user").findOne({ email });
          assert.equal(user?.role, "member");
          assert.equal(user?.emailVerified, false);
          assert.equal(user?.membershipStatus, undefined);
          const account = await db
            .collection("account")
            .findOne({ userId: user?._id });
          assert.ok(account?.password && account.password !== password);
          assert.equal(emails.length, 1);
          const login = await request("/sign-in/email", { email, password });
          assert.equal(login.status, 403);
          const weak = await request("/sign-up/email", {
            name: "Other Member",
            email: "weak@school.test",
            password: "short",
          });
          assert.equal(weak.status, 400);
          const invalidName = await request("/sign-up/email", {
            name: " ",
            email: "invalid@school.test",
            password,
          });
          assert.equal(invalidName.status, 400);
          assert.equal(
            await db
              .collection("user")
              .countDocuments({ email: "invalid@school.test" }),
            0,
          );
        },
      );

      await t.test(
        "email verification enables login and issues an HTTP-only session",
        async () => {
          const verificationURL = emails[0].text.match(/https?:\/\/\S+/)?.[0];
          assert.ok(verificationURL);
          const verified = await auth.handler(new Request(verificationURL));
          assert.ok([200, 302].includes(verified.status));
          const response = await request("/sign-in/email", { email, password });
          assert.equal(response.status, 200, await response.text());
          const cookies = response.headers.getSetCookie();
          assert.ok(cookies.some((value) => /httponly/i.test(value)));
          assert.ok(cookies.some((value) => /samesite=lax/i.test(value)));
          cookie = cookies.map((value) => value.split(";")[0]).join("; ");
          const session = await request("/get-session", undefined, { cookie });
          const data = await session.json();
          assert.equal(data.user.email, email);
          assert.equal(data.user.emailVerified, true);
          assert.equal(canPost(data.user), true);
          const forged = await request("/get-session", undefined, {
            cookie: "lostlink.session_token=forged",
          });
          assert.equal(await forged.json(), null);
        },
      );

      await t.test(
        "JWT issuance requires a session and exposes only signed identity claims",
        async () => {
          assert.equal((await request("/token")).status, 401);
          assert.equal(
            (await request("/token", undefined, {
              cookie: "lostlink.session_token=forged",
            })).status,
            401,
          );
          const response = await request("/token", undefined, { cookie });
          assert.equal(response.status, 200);
          const { token } = await response.json();
          assert.equal(typeof token, "string");
          const [header, body, signature] = token.split(".");
          const decodedHeader = JSON.parse(
            Buffer.from(header, "base64url").toString(),
          );
          const payload = JSON.parse(Buffer.from(body, "base64url").toString());
          const session = await (
            await request("/get-session", undefined, { cookie })
          ).json();
          assert.equal(payload.sub, session.user.id);
          assert.equal(payload.iss, config.baseURL);
          assert.equal(payload.aud, config.baseURL);
          assert.equal(payload.exp - payload.iat, 300);
          assert.ok(payload.exp > Math.floor(Date.now() / 1000));
          assert.deepEqual(Object.keys(payload).sort(), [
            "aud", "exp", "iat", "iss", "sub",
          ]);

          const jwksResponse = await request("/jwks");
          assert.equal(jwksResponse.status, 200);
          const { keys } = await jwksResponse.json();
          const jwk = keys.find(
            (key: { kid: string }) => key.kid === decodedHeader.kid,
          );
          assert.ok(jwk);
          assert.equal(jwk.d, undefined);
          assert.equal(decodedHeader.alg, "EdDSA");
          const publicKey = createPublicKey({ key: jwk, format: "jwk" });
          assert.equal(
            verify(
              null,
              Buffer.from(`${header}.${body}`),
              publicKey,
              Buffer.from(signature, "base64url"),
            ),
            true,
          );
          const tampered = Buffer.from(
            JSON.stringify({ ...payload, sub: "another-user" }),
          ).toString("base64url");
          assert.equal(
            verify(
              null,
              Buffer.from(`${header}.${tampered}`),
              publicKey,
              Buffer.from(signature, "base64url"),
            ),
            false,
          );

          const storedKey = await db.collection("jwks").findOne({});
          assert.ok(storedKey?.privateKey);
          assert.equal(storedKey.privateKey.includes('"d"'), false);
        },
      );

      await t.test(
        "any email domain can verify and log in while role changes and foreign origins stay restricted",
        async () => {
          const otherEmail = "outside@other.test";
          assert.equal(
            (
              await request("/sign-up/email", {
                name: "Other Member",
                email: otherEmail,
                password,
                role: "admin",
                membershipStatus: "approved",
              })
            ).status,
            200,
          );
          const otherUser = await db
            .collection("user")
            .findOne({ email: otherEmail });
          assert.equal(otherUser?.membershipStatus, undefined);
          assert.equal(otherUser?.role, "member");
          assert.equal(
            (await request("/sign-in/email", { email: otherEmail, password })).status,
            403,
          );
          const verificationURL = emails.find((message) => message.to === otherEmail)
            ?.text.match(/https?:\/\/\S+/)?.[0];
          assert.ok(verificationURL);
          await auth.handler(new Request(verificationURL));
          // Existing pending accounts gain access without rewriting user data.
          await db.collection("user").updateOne(
            { email: otherEmail }, { $set: { membershipStatus: "pending" } },
          );
          const otherLogin = await request("/sign-in/email", { email: otherEmail, password });
          assert.equal(otherLogin.status, 200);
          const otherCookie = otherLogin.headers.getSetCookie()
            .map((value) => value.split(";")[0]).join("; ");
          const otherSession = await (
            await request("/get-session", undefined, { cookie: otherCookie })
          ).json();
          assert.equal(otherSession.user.emailVerified, true);
          assert.equal(otherSession.user.role, "member");
          assert.equal(canPost(otherSession.user), true);
          await request("/sign-up/email", {
            name: "Duplicate",
            email: email.toUpperCase(),
            password,
          });
          assert.equal(
            await db.collection("user").countDocuments({ email }),
            1,
          );
          await request(
            "/update-user",
            { name: "Updated Member", role: "admin", emailVerified: false },
            { cookie },
          );
          assert.equal(
            (await db.collection("user").findOne({ email }))?.role,
            "member",
          );
          const foreign = await request(
            "/sign-in/email",
            { email, password },
            { origin: "https://evil.test" },
          );
          assert.equal(foreign.status, 403);
        },
      );

      await t.test(
        "only verified administrators can read the scoped overview and role changes apply to an existing session",
        async () => {
          const headers = new Headers({ cookie });
          const getUser = async () => {
            const session = await auth.api.getSession({ headers });
            assert.ok(session);
            return session.user;
          };
          const getDatabase = async () => db;
          const member = await getUser();
          assert.equal(accountHome(member), "/discover");
          assert.equal(await readAdminOverview(member, async () => {
            assert.fail("Member access must stop before database reads");
          }), null);

          const unverifiedEmail = "unverified@school.test";
          assert.equal((await request("/sign-up/email", {
            name: "Unverified account", email: unverifiedEmail, password,
          })).status, 200);
          assert.equal(await setAccountRole(db, unverifiedEmail, "admin"), false);
          assert.equal(canAccessAdmin({ emailVerified: false, role: "admin" }), false);
          assert.equal(await setAccountRole(db, email.toUpperCase(), "admin"), true);
          const admin = await getUser();
          assert.equal(accountHome(admin), "/admin");

          await ensureAdminOverviewIndexesV3(db);
          const pending = {
            organization: "community", moderation: "pending", title: "Report awaiting review",
            type: "found", category: "Electronics", description: "Private report text",
            ownerId: "member-id", createdAt: new Date(),
          };
          await db.collection("reports").insertMany([
            ...Array.from({ length: 11 }, () => ({ ...pending })),
            { ...pending, moderation: "published" },
            { ...pending, organization: "other" },
          ]);
          await db.collection("claims").insertMany([
            { organization: "community", status: "pending", identifyingDetail: "Private answer" },
            { organization: "community", status: "withdrawn" },
            { organization: "other", status: "pending" },
            { organization: "community", status: "rejected" },
            { organization: "other", status: "rejected" },
            { organization: "community", status: "approved" },
            { organization: "community", status: "fulfilled" },
            { organization: "other", status: "approved" },
          ]);
          await db.collection("return_events").insertMany([
            { organization: "community", notes: "Private handoff notes" },
            { organization: "community", notes: "Private pickup location" },
            { organization: "other" },
          ]);
          const entityId = randomUUID();
          const event = {
            organization: "community", entityId, createdAt: new Date(1000),
            actorId: "private actor", reason: "private reason", href: "https://private.test",
          };
          const newer = new Date(2000);
          const { insertedIds } = await db.collection("audit_events").insertMany([
            { ...event, action: "report.published", createdAt: newer },
            { ...event, action: "report.hidden" },
            { ...event, action: "claim.approved" },
            { ...event, action: "claim.rejected" },
            { ...event, action: "claim.cancelled", entityId: "../private?proof=secret" },
            { ...event, action: "claim.fulfilled" },
            { ...event, action: "claim.submitted", createdAt: newer },
            { ...event, action: "report.hidden", organization: "other", createdAt: newer },
          ]);
          const overview = await readAdminOverview(admin, getDatabase);
          assert.ok(overview);
          assert.equal(overview.pendingReports, 11);
          assert.equal(overview.pendingClaims, 1);
          assert.equal(overview.rejectedClaims, 1);
          assert.equal(overview.reservedPickups, 1);
          assert.equal(overview.completedReturns, 2);
          const claimPath = `/admin/claims/${entityId}`;
          assert.deepEqual(overview.recentActivity, [
            { id: insertedIds[0].toHexString(), label: "Report published", href: `/admin/reports/${entityId}`, createdAt: newer },
            { id: insertedIds[5].toHexString(), label: "Return recorded", href: claimPath, createdAt: event.createdAt },
            { id: insertedIds[4].toHexString(), label: "Reservation cancelled", href: "/admin/claims", createdAt: event.createdAt },
            { id: insertedIds[3].toHexString(), label: "Claim rejected", href: claimPath, createdAt: event.createdAt },
            { id: insertedIds[2].toHexString(), label: "Claim approved", href: claimPath, createdAt: event.createdAt },
          ]);
          assert.equal(overview.recentReports.length, 10);
          assert.deepEqual(Object.keys(overview.recentReports[0]).sort(), [
            "_id", "cover", "createdAt", "description", "title", "type",
          ]);

          assert.equal(await setAccountRole(db, email, "member"), true);
          const demoted = await getUser();
          assert.equal(accountHome(demoted), "/discover");
          assert.equal(await readAdminOverview(demoted, getDatabase), null);
        },
      );

      await t.test(
        "password recovery is single-use and revokes old sessions",
        async () => {
          const known = await request("/request-password-reset", {
            email,
            redirectTo: "/reset-password",
          });
          const unknown = await request("/request-password-reset", {
            email: "nobody@school.test",
            redirectTo: "/reset-password",
          });
          assert.equal(known.status, unknown.status);
          assert.deepEqual(await known.json(), await unknown.json());
          const resetEmail = emails.findLast((message) =>
            message.subject.includes("Reset"),
          );
          const resetURL = resetEmail?.text.match(/https?:\/\/\S+/)?.[0];
          assert.ok(resetURL);
          const redirectResponse = await auth.handler(new Request(resetURL));
          const location = redirectResponse.headers.get("location");
          assert.ok(location);
          const token = new URL(location, config.baseURL).searchParams.get(
            "token",
          );
          assert.ok(token);
          const newPassword = "a-new-long-password-456";
          assert.equal(
            (await request("/reset-password", { token, newPassword })).status,
            200,
          );
          assert.equal(
            (await request("/reset-password", { token, newPassword })).status,
            400,
          );
          assert.equal(
            await (await request("/get-session", undefined, { cookie })).json(),
            null,
          );
          assert.equal(
            (await request("/sign-in/email", { email, password })).status,
            401,
          );
          assert.equal((await request("/token", undefined, { cookie })).status, 401);
          const login = await request("/sign-in/email", {
            email,
            password: newPassword,
          });
          assert.equal(login.status, 200);
          cookie = login.headers
            .getSetCookie()
            .map((value) => value.split(";")[0])
            .join("; ");
          assert.equal(
            (await request("/sign-out", {}, { cookie })).status,
            200,
          );
          assert.equal(
            await (await request("/get-session", undefined, { cookie })).json(),
            null,
          );
          assert.equal((await request("/token", undefined, { cookie })).status, 401);
        },
      );

      await t.test("repeated login attempts are rate limited", async () => {
        let response: Response | undefined;
        for (let attempt = 0; attempt < 6; attempt++)
          response = await request(
            "/sign-in/email",
            { email, password: "wrong-password" },
            { ip: "198.51.100.20" },
          );
        assert.equal(response?.status, 429);
      });
    } finally {
      await client.close();
      await replicaSet.stop();
    }
  },
);
