// /mitteilungen: messages from admins and from creators of polls (worker/domain/messages.ts). One-way: nothing to
// answer. Everything shown counts as read.
import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { useEffect } from "preact/hooks";
import type { ReceivedMessage } from "../../shared/types";
import { api } from "../api";
import { refreshBadge } from "../badge";
import { stamp } from "../format";
import { invalidate, useQuery } from "../store";
import { Empty, ErrorBox, Spinner, TopBar, useDocumentTitle } from "../ui";

export function MessagesPage() {
  useDocumentTitle(t({ message: "Messages", context: "one-way notices" }));
  const { data, error, loading } = useQuery<{ messages: ReceivedMessage[] }>("/messages", { refreshMs: 30_000 });
  const messages = data?.messages ?? [];
  const newest = messages[0]?.id ?? 0;
  const unread = messages.some((m) => !m.read);

  useEffect(() => {
    if (!unread || !newest) return;
    // Read-only views of admins refuse it; the list stays as it is
    api
      .post("/messages/read", { upToId: newest })
      .then(() => {
        invalidate("/messages/unread");
        refreshBadge();
      })
      .catch(() => undefined);
  }, [newest, unread]);

  return (
    <main class="page">
      <TopBar title={t({ message: "Messages", context: "one-way notices" })} kicker={t`Profile`} back="/profil" />
      <div class="content">
        {error ? <ErrorBox error={error} /> : null}
        {loading && !data ? <Spinner /> : null}
        {data && !messages.length ? (
          <Empty icon="mail" title={t`No messages`}>
            {t`Admins and whoever created a poll you took part in can send you messages here. They are deleted after 90 days.`}
          </Empty>
        ) : null}
        {messages.length ? (
          <ul class="list">
            {messages.map((m) => (
              <li>
                <div class={`list-row message-row${m.read ? "" : " unread"}`}>
                  <span class="main">
                    <span class="title">
                      {m.senderName ?? t`Deleted person`} · {m.context}
                    </span>
                    <span class="message-text">{m.text}</span>
                    <span class="sub">{stamp(m.createdAt)}</span>
                  </span>
                  {m.read ? null : (
                    <>
                      <span class="dot" aria-hidden="true" />
                      <span class="sr-only">
                        <Trans>(new)</Trans>
                      </span>
                    </>
                  )}
                </div>
              </li>
            ))}
          </ul>
        ) : null}
        {messages.length ? <p class="small muted">{t`Messages cannot be answered. They are deleted after 90 days.`}</p> : null}
      </div>
    </main>
  );
}
