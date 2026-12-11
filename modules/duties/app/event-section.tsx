// The duties' part of the event page (worker: modules/duties/worker/event-page.ts): the info for helpers, and from the
// start on who had which duty, with "Add helpers" for managers.
import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { useEffect, useState } from "preact/hooks";
import type { EventDetail } from "../../../shared/types";
import { type DutyBlock, EventDutyManager, forChild } from "../../../src/duty-manage";
import { Icon } from "../../../src/icons";
import { invalidate } from "../../../src/store";
import { Button, CoachMark } from "../../../src/ui";
import { markInfoSeen } from "./helper-info";

interface DutyEventDetail {
  helperNotes: string | null;
  past: { blocks: DutyBlock[]; canManage: boolean } | null;
}

export function DutyEventSection({ event, data, reload }: { event: EventDetail; data: unknown; reload: () => void }) {
  const detail = data as DutyEventDetail;
  return (
    <>
      {detail.helperNotes ? <HelperNotesCard eventId={event.id} notes={detail.helperNotes} /> : null}
      {detail.past ? <PastHelpers eventId={event.id} blocks={detail.past.blocks} canManage={detail.past.canManage} onChanged={reload} /> : null}
    </>
  );
}

/** Info for helpers; counts as seen once shown here ("New info" under "My duties" in the Helpers tab). */
function HelperNotesCard({ eventId, notes }: { eventId: number; notes: string }) {
  useEffect(() => markInfoSeen([{ id: eventId, notes }]), [eventId, notes]);
  return (
    <section class="card card-pad" aria-label={t`Info for helpers`}>
      <div class="small muted row-gap" style={{ fontWeight: 700, gap: "6px" }}>
        <Icon name="helping" size={16} />
        <Trans>INFO FOR HELPERS</Trans>
      </div>
      <p class="duty-info-text">{notes}</p>
    </section>
  );
}

/**
 * From the start on: every duty with the names, read-only and for good (e.g. washing the shirts after the game); the
 * Helpers tab lists upcoming events only. Coaches, admins and organisers add here who stepped in or did not come.
 */
function PastHelpers({ eventId, blocks, canManage, onChanged }: { eventId: number; blocks: DutyBlock[]; canManage: boolean; onChanged: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <section class="card card-pad stack-sm" aria-label={t`Helpers`}>
      <h2 class="section-title" style={{ margin: 0 }}>
        <Trans>Helpers</Trans>
      </h2>
      {blocks.length ? (
        <ul class="list" aria-label={t`Duties`}>
          {blocks.map((b) => (
            <li class="list-row">
              <Icon name="helping" size={20} />
              <span class="main">
                <span class="title">{b.label}</span>
                <span class="sub">
                  {b.entries.length
                    ? b.entries.map((e, i) => (
                        <>
                          {i ? ", " : ""}
                          <span class={e.mine || e.forMyChild ? "duty-me" : undefined}>
                            {e.name}
                            {e.child ? ` (${forChild(e.child)})` : ""}
                          </span>
                        </>
                      ))
                    : t`no one signed up`}
                </span>
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p class="small muted">
          <Trans>No helper duties were planned for this event.</Trans>
        </p>
      )}
      {canManage ? (
        <>
          <p class="small muted">
            <Trans>Did someone step in at short notice or not come after all? Add here who helped.</Trans>
          </p>
          <Button size="sm" variant="coach" onClick={() => setOpen(true)}>
            <CoachMark />
            <Trans>Add helpers</Trans>
          </Button>
        </>
      ) : null}
      {open ? (
        <EventDutyManager
          eventId={eventId}
          onClose={() => setOpen(false)}
          onChanged={() => {
            invalidate("/duties");
            onChanged();
          }}
        />
      ) : null}
    </section>
  );
}
