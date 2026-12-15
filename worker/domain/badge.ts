// Number on the app icon: what is waiting for a reaction? Unread @-mentions in
// the chat and open helper requests, each for the own person and for children
// the parents are in charge of, unread messages (Profile → Messages), and what
// switched-on modules count (an open poll). Deliberately no ordinary chat
// messages, otherwise a high number would be shown all the time.
import { first } from "../lib/db";
import { moduleBadgeCount } from "../modules";
import { CHILD_CHAT_OFF_SQL, LIMITED_TEAMS_SQL } from "./child-limits";
import { nowLocal } from "../lib/time";

export interface BadgeCount {
  count: number;
  mentions: number;
  requests: number;
  /** Unread messages of the account (worker/domain/messages.ts). */
  messages: number;
  /** Counted by modules (worker/module-api.ts, badgeCount). */
  modules: number;
}

/** Persons for whom an account sees mentions and requests (?1 account). */
const PERSONS = `
  persons(person_id) AS (
    SELECT person_id FROM accounts WHERE id = ?1
    UNION
    SELECT g.child_id FROM guardianships g JOIN accounts a ON a.person_id = g.guardian_id WHERE a.id = ?1
  )`;

export async function badgeCount(db: D1Database, accountId: number, now = Date.now()): Promise<BadgeCount> {
  const row = await first<{ mentions: number; requests: number; messages: number }>(
    db,
    `WITH ${PERSONS}
     SELECT
       (SELECT COUNT(*) FROM chat_mentions m
         WHERE m.person_id IN (SELECT person_id FROM persons)
           AND m.message_id > coalesce((SELECT r.last_read_id FROM chat_reads r WHERE r.account_id = ?1 AND r.team_id = m.team_id), 0)
           -- Mentions of a child only count where parents are involved and have not opted out of the chat
           -- Without read permission from the parents a child cannot read the chat, so cannot mark anything as read either
           AND NOT (m.person_id = (SELECT person_id FROM accounts WHERE id = ?1)
                    AND EXISTS (SELECT 1 FROM teams t WHERE t.id = m.team_id AND t.parents_enabled = 1)
                    AND EXISTS (SELECT 1 FROM guardianships g WHERE g.child_id = m.person_id)
                    AND EXISTS (SELECT 1 FROM child_permissions cp WHERE cp.child_id = m.person_id AND cp.may_read_chat = 0))
           -- Likewise where age class or team keep players out of the chat (children in the app)
           AND NOT (m.person_id = (SELECT person_id FROM accounts WHERE id = ?1) AND ${CHILD_CHAT_OFF_SQL("m.team_id")}
                    AND NOT EXISTS (SELECT 1 FROM team_memberships cm WHERE cm.team_id = m.team_id AND cm.person_id = m.person_id AND cm.role = 'coach'))
           AND (m.person_id = (SELECT person_id FROM accounts WHERE id = ?1)
                OR (EXISTS (SELECT 1 FROM teams t WHERE t.id = m.team_id AND t.parents_enabled = 1)
                    AND NOT EXISTS (SELECT 1 FROM chat_optouts o WHERE o.account_id = ?1 AND o.team_id = m.team_id)))
       ) AS mentions,
       (SELECT COUNT(*) FROM help_requests h JOIN events e ON e.id = h.event_id
         WHERE h.status = 'open' AND h.person_id IN (SELECT person_id FROM persons)
           -- A player whose age class or team does not let them answer requests: the parents answer (children in the app)
           AND NOT (h.person_id = (SELECT person_id FROM accounts WHERE id = ?1)
                    AND h.team_id IN (SELECT team_id FROM (${LIMITED_TEAMS_SQL}) WHERE child_account = 0 OR child_help = 0))
           AND e.cancelled_at IS NULL AND e.starts_at > ?2
       ) AS requests,
       (SELECT COUNT(*) FROM message_recipients mr WHERE mr.account_id = ?1 AND mr.read_at IS NULL) AS messages`,
    accountId,
    nowLocal(now),
  );
  const mentions = row?.mentions ?? 0;
  const requests = row?.requests ?? 0;
  const messages = row?.messages ?? 0;
  const modules = await moduleBadgeCount(db, accountId, nowLocal(now));
  return { count: mentions + requests + messages + modules, mentions, requests, messages, modules };
}
