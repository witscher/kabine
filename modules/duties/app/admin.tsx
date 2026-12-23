// Admin → Helper duties in three tabs: the duty plans (which duties a game gets and who helps), the duties themselves
// and the approvals. Only admins change them.
import { plural, t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { useState } from "preact/hooks";
import { api, errorMessage } from "../../../src/api";
import { type DutyTypeInfo, helpersBody, helpersValid, SlotsStepper, taskLabel, TaskWhenField, type TemplateInfo, typeHelpers, useTeamOptions, WhoHelpsField, whoText } from "../../../src/duty-blocks";
import { Icon } from "../../../src/icons";
import { useMe } from "../../../src/session";
import { invalidate, useQuery } from "../../../src/store";
import { Button, confirmDialog, ErrorBox, Field, Notice, Segmented, Sheet, Spinner, SwitchRow, TextField, toast, TopBar, useDocumentTitle } from "../../../src/ui";
import { ApprovalsPanel } from "./approvals";
import { adultsOnlyHelp, needsSkillHelp, notifyOpenHelp } from "./help";

type TemplateItem = TemplateInfo["items"][number];

function typeSub(type: DutyTypeInfo): string {
  return [
    type.whoQualified ? t`Approved people from all teams` : type.mode === "task" ? t`Task` : t`Shift on site`,
    type.noteAllowed ? t`with note` : null,
    type.notifyOpen === false ? t`without “helpers wanted”` : null,
    type.adultsOnly ? t`adults only` : null,
    type.needsSkill && !type.whoQualified ? (type.skillGrant === "admin" ? t`approved by an admin` : t`needs prior knowledge`) : null,
    type.archived ? t`archived` : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** Who helps on a line, as the server sends it (it fills in the duty type where the line has nothing of its own). */
function lineHelpers(it: TemplateItem, type: DutyTypeInfo | undefined) {
  const own = typeHelpers(type);
  return { who: it.who ?? own.who, assignOnly: it.assignOnly ?? own.assignOnly, mode: it.helperMode ?? "default", teams: it.helperTeams ?? [] };
}

function lineTime(it: TemplateItem, type: DutyTypeInfo | undefined): string {
  if (type?.mode === "task") return taskLabel(it.taskWhen === "before" ? "start" : "end");
  const { beforeMin, afterMin } = it;
  if (!beforeMin && !afterMin) return t`during the game`;
  if (!afterMin) return t`from ${beforeMin} min before until the end`;
  if (!beforeMin) return t`from the start until ${afterMin} min after`;
  return t`from ${beforeMin} min before until ${afterMin} min after`;
}

/** One duty of a plan: name, slots and time, and the sentence who helps. */
function PlanLine({ it, type, teamName }: { it: TemplateItem; type: DutyTypeInfo | undefined; teamName: (id: number) => string }) {
  const slots = it.slots;
  const h = lineHelpers(it, type);
  return (
    <span class="main">
      <span class="title">
        {type?.name ?? t`Duty`} <span class="muted plan-slots">{plural(slots, { one: "# slot", other: "# slots" })}</span>
      </span>
      <span class="sub">{lineTime(it, type)}</span>
      <span class="sub plan-who">{whoText({ who: h.who, assignOnly: h.assignOnly, mode: h.mode, teamNames: h.teams.map(teamName) })}</span>
    </span>
  );
}

type Tab = "plan" | "duties" | "approvals";

export const AdminDutiesPage = () => <DutiesAdmin initial="plan" />;
/** The page of its own from before; links to it open the tab. */
export const AdminApprovalsPage = () => <DutiesAdmin initial="approvals" />;

function DutiesAdmin({ initial }: { initial: Tab }) {
  useDocumentTitle(t`Helper duties`);
  const me = useMe();
  const [tab, setTab] = useState<Tab>(initial);
  const types = useQuery<{ types: DutyTypeInfo[] }>(me.isAdmin ? "/duty-types?all=1" : null);
  const templates = useQuery<{ templates: TemplateInfo[] }>(me.isAdmin ? "/duty-templates" : null);
  if (!me.isAdmin) {
    return (
      <main class="page">
        <TopBar title={t`Helper duties`} back="/verwaltung" />
        <div class="content">
          <Notice kind="warn">
            <Trans>This area is for admins only.</Trans>
          </Notice>
        </div>
      </main>
    );
  }
  const reload = () => {
    void types.reload();
    void templates.reload();
    invalidate("/duties");
  };
  const allTypes = types.data?.types ?? [];
  const loading = !types.data || !templates.data;
  return (
    <main class="page">
      <TopBar title={t`Helper duties`} kicker={t`Administration`} back="/verwaltung" />
      <div class="content">
        <Segmented<Tab>
          label={t`Area`}
          value={tab}
          onChange={setTab}
          options={[
            { value: "plan", label: t`Duty plan` },
            { value: "duties", label: t`Duties` },
            { value: "approvals", label: t`Approvals` },
          ]}
        />
        {types.error ? <ErrorBox error={types.error} onRetry={types.reload} /> : null}
        {templates.error ? <ErrorBox error={templates.error} onRetry={templates.reload} /> : null}
        {tab === "approvals" ? (
          <ApprovalsPanel />
        ) : loading ? (
          types.error || templates.error ? null : (
            <Spinner />
          )
        ) : tab === "plan" ? (
          <PlansPanel types={allTypes} templates={templates.data!.templates} onChanged={reload} />
        ) : (
          <TypesPanel types={allTypes} onChanged={reload} />
        )}
      </div>
    </main>
  );
}

function PlansPanel({ types, templates, onChanged }: { types: DutyTypeInfo[]; templates: TemplateInfo[]; onChanged: () => void }) {
  const [edit, setEdit] = useState<TemplateInfo | "new" | null>(null);
  const teams = useTeamOptions();
  const teamName = (id: number) => teams.find((tm) => tm.id === id)?.name ?? "?";
  const typeOf = (id: number) => types.find((ty) => ty.id === id);
  const automatic = types.filter((ty) => ty.whoQualified && !ty.archived && (ty.usage?.ageClasses ?? 0) > 0);
  return (
    <>
      <p class="small muted">
        <Trans>Which duties a game gets, and who helps. Coaches choose the plan for home and away games in their team.</Trans>
      </p>
      {templates.map((tpl) => {
        const name = tpl.name;
        return (
          <section class="card card-pad stack-sm" aria-label={tpl.name}>
            <div class="plan-head">
              <div>
                <h2 class="section-title">{tpl.name}</h2>
                {tpl.defaultFor ? <span class="small muted">{tpl.defaultFor === "home" ? t`Default for home games` : t`Default for away games`}</span> : null}
              </div>
              <Button size="sm" aria-label={t`Edit ${name}`} onClick={() => setEdit(tpl)}>
                <Trans>Edit</Trans>
              </Button>
            </div>
            {tpl.items.length ? (
              <ul class="plan-lines">
                {tpl.items.map((it) => (
                  <li>
                    <PlanLine it={it} type={typeOf(it.dutyTypeId)} teamName={teamName} />
                  </li>
                ))}
              </ul>
            ) : (
              <p class="small muted">
                <Trans>No duties.</Trans>
              </p>
            )}
          </section>
        );
      })}
      <Button variant="dashed" size="sm" icon="plus" onClick={() => setEdit("new")}>
        <Trans>Add duty plan</Trans>
      </Button>
      {automatic.length ? (
        <section class="stack-sm" aria-label={t`Added automatically`}>
          <h2 class="section-title">
            <Trans>Added automatically</Trans>
          </h2>
          <ul class="list">
            {automatic.map((ty) => {
              const classes = ty.usage!.ageClasses;
              return (
                <li>
                  <a class="list-row" href="/verwaltung/altersklassen">
                    <span class="main">
                      <span class="title">{ty.name}</span>
                      <span class="sub">
                        {plural(classes, { one: "Home games of # age group, for approved people from all teams", other: "Home games of # age groups, for approved people from all teams" })}
                      </span>
                    </span>
                    <Icon name="chevron" size={18} />
                  </a>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}
      {edit ? <TemplateSheet template={edit === "new" ? null : edit} types={types} onClose={() => setEdit(null)} onDone={onChanged} /> : null}
    </>
  );
}

function TypesPanel({ types, onChanged }: { types: DutyTypeInfo[]; onChanged: () => void }) {
  const [edit, setEdit] = useState<DutyTypeInfo | "new" | null>(null);
  return (
    <>
      <p class="small muted">
        <Trans>What there is to do in the club. Who helps is set in the duty plan.</Trans>
      </p>
      <ul class="list">
        {types.map((type) => (
          <li>
            <button type="button" class={`list-row ${type.archived ? "muted" : ""}`} onClick={() => setEdit(type)}>
              <span class="main">
                <span class="title">{type.name}</span>
                <span class="sub">{typeSub(type)}</span>
              </span>
              <Icon name="chevron" size={18} />
            </button>
          </li>
        ))}
      </ul>
      <Button variant="dashed" size="sm" icon="plus" onClick={() => setEdit("new")}>
        <Trans>Add duty</Trans>
      </Button>
      {edit ? <DutyTypeSheet type={edit === "new" ? null : edit} onClose={() => setEdit(null)} onDone={onChanged} /> : null}
    </>
  );
}

/** Delete only when the duty type is used nowhere; otherwise the hint to archive it. */
function DeleteDutyType({ type, onDone, onClose }: { type: DutyTypeInfo; onDone: () => void; onClose: () => void }) {
  const used = type.usage ?? { blocks: 0, templates: 0, ageClasses: 0, grants: 0 };
  const where = [
    used.blocks ? plural(used.blocks, { one: "# event", other: "# events" }) : null,
    used.templates ? plural(used.templates, { one: "# duty plan", other: "# duty plans" }) : null,
    used.ageClasses ? plural(used.ageClasses, { one: "# age group", other: "# age groups" }) : null,
  ].filter(Boolean);
  const grants = used.grants;
  const places = where.join(t` and `);
  const name = type.name;
  return (
    <div class="stack-sm">
      <Button
        variant="ghost"
        icon="trash"
        disabled={where.length > 0}
        onClick={async () => {
          const ok = await confirmDialog({ title: t`Delete ${name}?`, message: grants
              ? plural(grants, {
                  one: "The duty is used nowhere and disappears completely, together with # approval.",
                  other: "The duty is used nowhere and disappears completely, together with # approvals.",
                })
              : t`The duty is used nowhere and disappears completely.`, confirmLabel: t`Delete`, danger: true });
          if (!ok) return;
          await api.del(`/admin/duty-types/${type.id}`);
          toast(t`${name} deleted.`);
          onDone();
          onClose();
        }}
      >
        <Trans>Delete duty</Trans>
      </Button>
      {where.length ? (
        <p class="small muted">
          <Trans>It cannot be deleted while it is in {places}. Archiving hides it for new things.</Trans>
        </p>
      ) : null}
    </div>
  );
}

function DutyTypeSheet({ type, onClose, onDone }: { type: DutyTypeInfo | null; onClose: () => void; onDone: () => void }) {
  const [name, setName] = useState(type?.name ?? "");
  const [mode, setMode] = useState<"onsite" | "task">(type?.mode ?? "onsite");
  // Who helps is set in the duty plan; here it only stays as the suggestion for new lines. A type taken from all teams
  // has nobody of a team: parents when it becomes a duty of the team
  const who = {
    parents: type ? type.whoParents || type.whoQualified : true,
    players: type?.whoPlayers ?? false,
    coaches: type?.whoCoaches ?? false,
    members: type?.whoMembers ?? false,
  };
  const [noteAllowed, setNoteAllowed] = useState(type?.noteAllowed ?? false);
  const [needsSkill, setNeedsSkill] = useState(type?.needsSkill ?? false);
  const [skillGrant, setSkillGrant] = useState<"self" | "admin">(type?.skillGrant ?? "self");
  const [notifyOpen, setNotifyOpen] = useState(type?.notifyOpen ?? true);
  const [adultsOnly, setAdultsOnly] = useState(type?.adultsOnly ?? false);
  const [archived, setArchived] = useState(type?.archived ?? false);
  // Taken by approved people from all teams (e.g. youth referees) or by the people of the team
  const [qualified, setQualified] = useState(type?.whoQualified ?? false);
  return (
    <Sheet open onClose={onClose} title={type ? type.name : t`New duty`}>
      <TextField label={t`Name`} value={name} onInput={setName} maxLength={40} placeholder={t`e.g. barbecue`} />
      <Segmented
        label={t`Who takes it`}
        value={qualified ? "approved" : "team"}
        onChange={(v) => {
          setQualified(v === "approved");
          // A duty of the team that was taken from all teams keeps its admin approvals
          if (v === "team" && type?.whoQualified) {
            setNeedsSkill(true);
            setSkillGrant("admin");
          }
        }}
        options={[
          { value: "team", label: t`As in the duty plan` },
          { value: "approved", label: t`Approved, all teams` },
        ]}
      />
      {type?.whoQualified && !qualified ? (
        <p class="small muted">
          <Trans>
            From now on it is a duty of the team: put it into the duty plans of the teams that need it. Age groups no longer get it automatically; time blocks already
            created and the approvals stay.
          </Trans>
        </p>
      ) : null}
      {qualified ? (
        <>
          <p class="small muted">
            <Trans>
              Everyone an admin approved for it takes this duty, from all teams, for example youth referees for the home games of the youngest age groups. Approve
              people under “Approvals”; under Admin → Age groups you choose which home games get it.
            </Trans>
          </p>
          {type ? (
            <ul class="list">
              <li>
                <SwitchRow label={t`Archived`} sub={t`No longer available for new duty plans and events. Existing duties remain.`} checked={archived} onChange={setArchived} />
              </li>
            </ul>
          ) : null}
        </>
      ) : (
        <>
          <Segmented
            label={t`Kind`}
            value={mode}
            onChange={setMode}
            options={[
              { value: "onsite", label: t`Shift on site` },
              { value: "task", label: t`Task` },
            ]}
          />
          <p class="small muted">
            {mode === "onsite" ? t`During the event, with start and end, for example the counter.` : t`Outside the event: ready by the start or done after it, for example washing the shirts.`}
          </p>
          <ul class="list">
            <li>
              <SwitchRow label={t`Note allowed`} sub={t`Whoever signs up can add something, e.g. which cake.`} checked={noteAllowed} onChange={setNoteAllowed} />
            </li>
            <li>
              <SwitchRow label={t`Adults only`} info={adultsOnlyHelp()} checked={adultsOnly} onChange={setAdultsOnly} />
            </li>
            <li>
              <SwitchRow label={t`Send “helpers wanted”`} info={notifyOpenHelp()} checked={notifyOpen} onChange={setNotifyOpen} />
            </li>
            <li>
              <SwitchRow
                label={t`Needs prior knowledge`}
                info={needsSkillHelp()}
                checked={needsSkill}
                onChange={setNeedsSkill}
              />
            </li>
            {needsSkill ? (
              <li style={{ padding: "4px 14px 12px" }}>
                <Segmented
                  label={t`Who approves`}
                  value={skillGrant}
                  onChange={setSkillGrant}
                  options={[
                    { value: "self", label: t`The person` },
                    { value: "admin", label: t`An admin` },
                  ]}
                />
              </li>
            ) : null}
            {type ? (
              <li>
                <SwitchRow label={t`Archived`} sub={t`No longer available for new duty plans and events. Existing duties remain.`} checked={archived} onChange={setArchived} />
              </li>
            ) : null}
          </ul>
        </>
      )}
      <Button
        variant="primary"
        size="lg"
        block
        disabled={!name.trim()}
        onClick={async () => {
          const body = {
            name: name.trim(),
            mode,
            whoParents: who.parents,
            whoPlayers: who.players,
            whoCoaches: who.coaches,
            whoMembers: who.members,
            noteAllowed,
            needsSkill,
            skillGrant,
            whoQualified: qualified,
            assignOnly: !qualified && (type?.assignOnly ?? false),
            notifyOpen,
            adultsOnly,
            archived,
          };
          try {
            if (type) await api.patch(`/admin/duty-types/${type.id}`, body);
            else await api.post("/admin/duty-types", body);
          } catch (err) {
            toast(errorMessage(err), "error");
            return;
          }
          toast(t`Saved.`);
          onDone();
          onClose();
        }}
      >
        <Trans>Save</Trans>
      </Button>
      {type && !type.whoQualified ? <MergeDutyType type={type} onDone={onDone} onClose={onClose} /> : null}
      {type ? <DeleteDutyType type={type} onDone={onDone} onClose={onClose} /> : null}
    </Sheet>
  );
}

/** Merge: templates, time slots and entries move to the chosen duty type, this one disappears. */
function MergeDutyType({ type, onDone, onClose }: { type: DutyTypeInfo; onDone: () => void; onClose: () => void }) {
  const all = useQuery<{ types: DutyTypeInfo[] }>("/duty-types?all=1");
  const others = (all.data?.types ?? []).filter((ty) => ty.id !== type.id && !ty.whoQualified && ty.mode === type.mode);
  const [into, setInto] = useState("");
  if (!others.length) return null;
  const target = others.find((ty) => String(ty.id) === into);
  const name = type.name;
  return (
    <details class="howto-fold">
      <summary>
        <Trans>Merge with another duty</Trans>
      </summary>
      <div class="stack-sm">
        <p class="small muted">
          <Trans>
            For duplicates such as “Stewards W” and “Stewards M”: duty plans, events, entries, prior knowledge and approvals move to the chosen duty, “{name}”
            disappears. Who helps stays as set in each plan.
          </Trans>
        </p>
        <Field label={t`Merge into`}>
          {(id) => (
            <select id={id} class="select" value={into} onChange={(e) => setInto((e.target as HTMLSelectElement).value)}>
              <option value="">{t`– Choose duty –`}</option>
              {others.map((ty) => (
                <option value={String(ty.id)}>{ty.name}</option>
              ))}
            </select>
          )}
        </Field>
        <Button
          disabled={!target}
          onClick={async () => {
            if (!target) return;
            const intoName = target.name;
            if (
              !(await confirmDialog({
                title: t`Merge ${name} into ${intoName}?`,
                message: t`Everything of “${name}” then belongs to “${intoName}”. This cannot be undone.`,
                confirmLabel: t`Merge`,
                danger: true,
              }))
            )
              return;
            try {
              await api.post(`/admin/duty-types/${type.id}/merge`, { intoId: target.id });
            } catch (err) {
              toast(errorMessage(err), "error");
              return;
            }
            toast(t`${name} is now ${intoName}.`);
            onDone();
            onClose();
          }}
        >
          <Trans>Merge</Trans>
        </Button>
      </div>
    </details>
  );
}

/** A duty plan: slim lines; a tap opens the line with everything about it. */
function TemplateSheet({ template, types, onClose, onDone }: { template: TemplateInfo | null; types: DutyTypeInfo[]; onClose: () => void; onDone: () => void }) {
  const choices = types.filter((ty) => !ty.whoQualified && (!ty.archived || template?.items.some((i) => i.dutyTypeId === ty.id)));
  const [name, setName] = useState(template?.name ?? "");
  const [items, setItems] = useState<TemplateItem[]>(template?.items ?? []);
  const [line, setLine] = useState<number | "new" | null>(null);
  const teams = useTeamOptions();
  const teamName = (id: number) => teams.find((tm) => tm.id === id)?.name ?? "?";
  const typeOf = (id: number) => types.find((ty) => ty.id === id);
  if (line !== null) {
    return (
      <LineSheet
        item={line === "new" ? null : items[line]!}
        choices={choices}
        // A duty that is in the plan already: the same people as there
        suggest={(typeId) => {
          const same = items.find((it) => it.dutyTypeId === typeId);
          return same ? lineHelpers(same, typeOf(typeId)) : typeHelpers(typeOf(typeId));
        }}
        onClose={() => setLine(null)}
        onSave={(it) => {
          setItems(line === "new" ? [...items, it] : items.map((x, n) => (n === line ? it : x)));
          setLine(null);
        }}
        onRemove={
          line === "new"
            ? null
            : () => {
                setItems(items.filter((_, n) => n !== line));
                setLine(null);
              }
        }
      />
    );
  }
  return (
    <Sheet open onClose={onClose} title={template ? template.name : t`New duty plan`}>
      <TextField label={t`Name`} value={name} onInput={setName} maxLength={40} placeholder={t`e.g. home game with barbecue`} />
      {items.length ? (
        <ul class="list" aria-label={t`Duties`}>
          {items.map((it, i) => (
            <li>
              <button type="button" class="list-row" onClick={() => setLine(i)}>
                <PlanLine it={it} type={typeOf(it.dutyTypeId)} teamName={teamName} />
                <Icon name="chevron" size={18} />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <Button variant="dashed" size="sm" icon="plus" disabled={!choices.length} onClick={() => setLine("new")}>
        <Trans>Add duty</Trans>
      </Button>
      <p class="small muted">
        <Trans>Changes apply to upcoming games where no one has signed up yet.</Trans>
      </p>
      <Button
        variant="primary"
        size="lg"
        block
        disabled={!name.trim()}
        onClick={async () => {
          const body = { name: name.trim(), items };
          if (template) await api.put(`/admin/duty-templates/${template.id}`, body);
          else await api.post("/admin/duty-templates", body);
          toast(t`Duty plan saved.`);
          onDone();
          onClose();
        }}
      >
        <Trans>Save</Trans>
      </Button>
      {template && !template.defaultFor ? (
        <Button
          variant="danger"
          icon="trash"
          onClick={async () => {
            const templateName = template.name;
            if (
              !(await confirmDialog({
                title: t`Delete duty plan ${templateName}?`,
                message: t`Teams with this duty plan will then use the default again.`,
                confirmLabel: t`Delete`,
                danger: true,
              }))
            )
              return;
            await api.del(`/admin/duty-templates/${template.id}`);
            toast(t`Duty plan deleted.`);
            onDone();
            onClose();
          }}
        >
          <Trans>Delete duty plan</Trans>
        </Button>
      ) : null}
    </Sheet>
  );
}

/** One duty of a plan: which, when, how many slots and who helps. */
function LineSheet(props: {
  item: TemplateItem | null;
  choices: DutyTypeInfo[];
  suggest: (typeId: number) => ReturnType<typeof typeHelpers>;
  onClose: () => void;
  onSave: (it: TemplateItem) => void;
  onRemove: (() => void) | null;
}) {
  const [it, setIt] = useState<TemplateItem>(props.item ?? { dutyTypeId: 0, slots: 1, beforeMin: 0, afterMin: 0, taskWhen: "after" });
  const type = props.choices.find((ty) => ty.id === it.dutyTypeId);
  const helpers = lineHelpers(it, type);
  const update = (patch: Partial<TemplateItem>) => setIt({ ...it, ...patch });
  const minutes = (key: "beforeMin" | "afterMin", label: string) => (
    <input class="input" type="number" inputMode="numeric" min={0} max={600} step={5} value={it[key]} aria-label={label} onInput={(e) => update({ [key]: clampMin((e.target as HTMLInputElement).value) })} />
  );
  return (
    <Sheet open onClose={props.onClose} title={type?.name ?? t`Add duty`}>
      <Field label={t`Duty`}>
        {(id) => (
          <select
            id={id}
            class="select"
            value={String(it.dutyTypeId || "")}
            onChange={(e) => {
              const dutyTypeId = Number((e.target as HTMLSelectElement).value);
              update({ dutyTypeId, ...(dutyTypeId ? helpersBody(props.suggest(dutyTypeId)) : {}) });
            }}
          >
            {!it.dutyTypeId ? <option value="">{t`– Choose duty –`}</option> : null}
            {props.choices.map((c) => (
              <option value={String(c.id)}>{c.name}</option>
            ))}
          </select>
        )}
      </Field>
      {type ? (
        <>
          {type.mode === "task" ? (
            <TaskWhenField value={it.taskWhen === "before" ? "start" : "end"} onChange={(v) => update({ taskWhen: v === "start" ? "before" : "after" })} />
          ) : (
            <div class="tpl-minutes">
              <label>
                {minutes("beforeMin", t`Minutes before start`)} <Trans>min before start</Trans>
              </label>
              <label>
                {minutes("afterMin", t`Minutes after end`)} <Trans>min after end</Trans>
              </label>
            </div>
          )}
          <SlotsStepper value={it.slots} onChange={(slots) => update({ slots })} />
          <WhoHelpsField value={helpers} allowRotate onChange={(h) => update(helpersBody(h))} />
        </>
      ) : null}
      <Button variant="primary" size="lg" block disabled={!type || !helpersValid(helpers)} onClick={() => props.onSave({ ...it, ...helpersBody(helpers) })}>
        <Trans>Apply</Trans>
      </Button>
      {props.onRemove ? (
        <Button variant="ghost" icon="trash" onClick={props.onRemove}>
          <Trans>Remove from the plan</Trans>
        </Button>
      ) : null}
    </Sheet>
  );
}

function clampMin(v: string): number {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.max(0, Math.min(600, n)) : 0;
}
