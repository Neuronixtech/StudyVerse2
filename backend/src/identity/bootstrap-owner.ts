import { open } from "node:fs/promises";
import { parseArgs } from "node:util";
import { pathToFileURL } from "node:url";
import { isEmail } from "class-validator";
import { loadConfig } from "../config/app-config.js";
import { PrismaService } from "../database/prisma.service.js";
import { Passwords, normalizeEmail, digest, randomProof } from "./security.js";

// Operators verify mailbox ownership out of band. Never attach Owner to a
// pre-existing account, including an unverified public registration.
export async function provisionOwner(
  db: PrismaService,
  email: string,
  displayName: string,
  password: string,
  enrollmentCode = randomProof(),
) {
  if (
    !isEmail(email) ||
    email.length > 320 ||
    displayName.trim().length < 2 ||
    displayName.length > 160
  )
    throw new Error("Invalid owner identity.");
  const passwordHash = await new Passwords().hash(password);
  await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(6812345)`;
    if (
      (await tx.userRole.count({ where: { role: { key: "OWNER" } } })) ||
      (await tx.auditLog.count({ where: { action: "owner.bootstrap" } }))
    )
      throw new Error("An Owner has already been provisioned.");
    const owner = await tx.user.create({
      data: {
        passkeyRecoveryHash: digest(enrollmentCode),
        email: email.trim(),
        normalizedEmail: normalizeEmail(email),
        displayName: displayName.trim(),
        emailVerifiedAt: new Date(),
        credential: { create: { passwordHash } },
        roles: { create: { role: { connect: { key: "OWNER" } } } },
      },
    });
    await tx.auditLog.create({
      data: {
        actorType: "SYSTEM",
        action: "owner.bootstrap",
        targetType: "User",
        targetId: owner.id,
      },
    });
  });
  return enrollmentCode;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values } = parseArgs({
    options: {
      email: { type: "string" },
      name: { type: "string" },
      "enrollment-file": { type: "string" },
    },
  });
  if (!values.email || !values.name || !values["enrollment-file"] || process.stdin.isTTY)
    throw new Error(
      "Supply --email, --name and a new protected --enrollment-file and pass the password on protected stdin.",
    );
  const db = new PrismaService(loadConfig(process.env));
  try {
    const chunks: Buffer[] = [];
    for await (const part of process.stdin) {
      if (!Buffer.isBuffer(part)) throw new Error("Invalid input");
      chunks.push(part);
    }
    const code = randomProof();
    const file = await open(values["enrollment-file"], "wx", 0o600);
    try {
      await file.writeFile(code + "\n");
    } finally {
      await file.close();
    }
    await provisionOwner(
      db,
      values.email,
      values.name,
      Buffer.concat(chunks)
        .toString("utf8")
        .replace(/\r?\n$/, ""),
      code,
    );
    console.log("Owner provisioned.");
  } catch {
    console.error(
      "Owner provisioning refused. Verify identity, bootstrap history and database configuration.",
    );
    process.exitCode = 1;
  } finally {
    await db.$disconnect();
  }
}
