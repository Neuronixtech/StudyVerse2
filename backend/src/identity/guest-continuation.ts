import type { Transaction } from "./security.js";

// The caller has locked the learner. A guest cookie is independent of the
// session cookie and proves possession of server-created carts and demo results.
export async function claimGuestWork(tx: Transaction, userId: string, guestHash: string) {
  const [cart] = await tx.$queryRaw<
    { id: string }[]
  >`SELECT id FROM carts WHERE guest_token_hash=${guestHash} AND status='ACTIVE' FOR UPDATE`;
  if (cart) {
    await tx.$executeRaw`INSERT INTO carts(id,user_id,updated_at) VALUES(gen_random_uuid(),${userId}::uuid,now())
      ON CONFLICT(user_id) WHERE status='ACTIVE' AND user_id IS NOT NULL DO NOTHING`;
    const [target] = await tx.$queryRaw<
      { id: string }[]
    >`SELECT id FROM carts WHERE user_id=${userId}::uuid AND status='ACTIVE' FOR UPDATE`;
    await tx.$executeRaw`INSERT INTO cart_items(id,cart_id,product_id,quantity,updated_at)
      SELECT gen_random_uuid(),${target.id}::uuid,product_id,quantity,now() FROM cart_items WHERE cart_id=${cart.id}::uuid
      ON CONFLICT(cart_id,product_id) DO UPDATE SET quantity=GREATEST(cart_items.quantity,EXCLUDED.quantity),updated_at=now()`;
    await tx.cart.update({
      where: { id: cart.id },
      data: { status: "MERGED", mergedIntoCartId: target.id },
    });
  }
  const attempts = await tx.$queryRaw<
    { id: string; test_id: string }[]
  >`SELECT a.id,a.test_id FROM test_attempts a JOIN tests t ON t.id=a.test_id
    WHERE a.guest_token_hash=${guestHash} AND t.is_free_demo AND a.status IN ('SUBMITTED','AUTO_SUBMITTED')
    ORDER BY a.test_id,a.started_at,a.id FOR UPDATE OF a`;
  for (const attempt of attempts) {
    await tx.$executeRaw`UPDATE test_attempts SET user_id=${userId}::uuid,guest_token_hash=NULL,
      attempt_number=(SELECT COALESCE(MAX(attempt_number),0)+1 FROM test_attempts WHERE user_id=${userId}::uuid AND test_id=${attempt.test_id}::uuid),
      updated_at=now() WHERE id=${attempt.id}::uuid AND guest_token_hash=${guestHash}`;
  }
}
