import { BadRequestException, ConflictException } from "@nestjs/common";

/**
 * The most permission keys one Staff invitation or permission replacement may carry.
 * The request validators and the Owner's permission catalogue response both use this
 * value, so the Staff management screen validates against the same limit.
 */
export const MAX_PERMISSION_KEYS = 128;

// Stable problem codes for cases the Staff management screen acts on.
export const revisionConflict = () =>
  new ConflictException({
    message: "Staff permissions changed. Reload before saving.",
    code: "permission_revision_conflict",
  });

export const unknownPermission = () =>
  new BadRequestException({ message: "Unknown staff permission.", code: "unknown_permission" });

// An explicit DENY override always wins. Ordinary replacement cannot lift it.
export const deniedPermission = (keys: readonly string[]) =>
  new ConflictException({
    message: "Explicitly denied permissions cannot be granted: " + keys.join(", ") + ".",
    code: "permission_denied_override",
  });
