// Messages (Profile → Messages, worker/domain/messages.ts): the unread count for the profile row and the tab dot, and
// what the senders use: the form with its confirm dialog and the sent messages with read counts (Administration →
// Messages, a poll's page in modules/polls).
import { plural, t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { useState } from "preact/hooks";
import type { SentMessage } from "../shared/types";
import { stamp } from "./format";
import { useSession } from "./session";
import { useQuery } from "./store";
import { Button, confirmDialog, Field, toast } from "./ui";

export const MESSAGE_MAX_LENGTH = 1000;

/** Unread messages of the own account; loads again when a screen opens with older data. */
export function useUnreadMessages(): number {
  const { me } = useSession();
  const { data } = useQuery<{ unread: number }>(me ? "/messages/unread" : null, { refreshMs: 60_000 });
  return data?.unread ?? 0;
}

/**
 * Text field and send button. `confirm` is the sentence of the confirm dialog (to whom it goes); `send` posts it and
 * answers with the number of recipients.
 */
export function MessageForm(props: { hint: string; confirm: string; disabled?: boolean; send: (text: string) => Promise<{ recipients: number }>; onSent?: () => void }) {
  const [text, setText] = useState("");
  return (
    <>
      <Field label={t({ message: "Message", context: "one-way notice" })} hint={props.hint}>
        {(fid) => (
          <textarea
            id={fid}
            class="textarea"
            rows={5}
            value={text}
            maxLength={MESSAGE_MAX_LENGTH}
            onInput={(e) => setText((e.target as HTMLTextAreaElement).value)}
          />
        )}
      </Field>
      <Button
        variant="primary"
        icon="send"
        disabled={props.disabled || !text.trim()}
        onClick={async () => {
          if (!(await confirmDialog({ title: t`Send message?`, message: props.confirm, confirmLabel: t`Send` }))) return;
          // Errors (e.g. nobody voted yet) show as a toast (Button)
          const { recipients } = await props.send(text.trim());
          toast(plural(recipients, { one: "Sent to one person.", other: "Sent to # people." }));
          setText("");
          props.onSent?.();
        }}
      >
        <Trans>Send</Trans>
      </Button>
    </>
  );
}

/** Sent messages with how many have read them; names of recipients are never shown. */
export function SentMessages({ messages, showSender }: { messages: SentMessage[]; showSender?: boolean }) {
  if (!messages.length) return null;
  return (
    <ul class="list" aria-label={t`Sent`}>
      {messages.map((m) => {
        const read = m.read;
        const total = m.recipients;
        return (
          <li>
            <div class="list-row message-row">
              <span class="main">
                <span class="sub">
                  {stamp(m.createdAt)} · {showSender && m.senderName ? `${m.senderName} · ` : ""}
                  {m.context}
                </span>
                <span class="message-text">{m.text}</span>
                <span class="sub">{t`${read} of ${total} read`}</span>
              </span>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
