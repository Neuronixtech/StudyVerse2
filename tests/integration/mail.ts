import { expect, type Page } from "@playwright/test";

type MailpitMessage = { Subject: string; Text: string; HTML: string; From: { Name: string; Address: string } };

/** Waits for the identity email to `email`, checks its branding and returns its one-time link. */
export async function mailLink(request: Page["request"], email: string, subject: string) {
  const mail = process.env.TEST_MAILPIT!;
  let messageId: string | undefined;
  await expect
    .poll(
      async () => {
        const response = await request.get(mail + "/api/v1/messages");
        const { messages } = (await response.json()) as { messages: { ID: string; To: { Address: string }[] }[] };
        messageId = messages.find((entry) => entry.To.some((to) => to.Address === email))?.ID;
        return Boolean(messageId);
      },
      { timeout: 20_000 },
    )
    .toBe(true);
  const message = (await (await request.get(mail + "/api/v1/message/" + messageId)).json()) as MailpitMessage;
  expect(message.Subject).toBe(subject);
  // The runner sees the sender settings only when it is given the backend's environment.
  if (process.env.AUTH_MAIL_FROM) expect(message.From.Address).toBe(process.env.AUTH_MAIL_FROM);
  if (process.env.AUTH_MAIL_FROM_NAME) expect(message.From.Name).toBe(process.env.AUTH_MAIL_FROM_NAME);
  const href = /https?:\/\/\S+#token=\S+/.exec(message.Text)?.[0];
  if (!href) throw new Error("The email has no one-time link");
  // The HTML part offers the same link as its button and as a copyable fallback.
  expect(message.HTML.split(`href="${href}"`)).toHaveLength(3);
  return new URL(href);
}
