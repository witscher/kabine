import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { clubName } from "./club";
import type { ComponentChildren, JSX } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import type { ParticipationStatus } from "../shared/types";
import { errorMessage } from "./api";
import { HELP, type HelpText, type HelpTopic } from "./help-texts";
import { Icon, type IconName } from "./icons";

// Headers -------------------------------------------------------------------------

export function TopBar(props: { title: string; kicker?: ComponentChildren; back?: string | (() => void); actions?: ComponentChildren }) {
  const goBack = () => {
    if (typeof props.back === "function") props.back();
    else if (history.length > 1) history.back();
    else location.assign(props.back ?? "/");
  };
  return (
    <header class="topbar">
      {props.back !== undefined ? (
        <button type="button" class="icon-btn" aria-label={t`Back`} onClick={goBack}>
          <Icon name="back" size={24} stroke={2.2} />
        </button>
      ) : null}
      <div style={{ flex: 1, minWidth: 0, paddingLeft: props.back === undefined ? "8px" : 0 }}>
        {props.kicker ? <div class="kicker">{props.kicker}</div> : null}
        <h1>{props.title}</h1>
      </div>
      {props.actions}
    </header>
  );
}

// Buttons -------------------------------------------------------------------------

type ButtonProps = Omit<JSX.HTMLAttributes<HTMLButtonElement>, "onClick" | "icon"> & {
  /** coach: only coaches and other leads can do this, in a view players and parents see too (docs/dev/design.md, Coach buttons). */
  variant?: "primary" | "secondary" | "accent" | "danger" | "danger-solid" | "ghost" | "dashed" | "coach";
  size?: "sm" | "md" | "lg";
  block?: boolean;
  icon?: IconName;
  disabled?: boolean;
  type?: "button" | "submit";
  /** Asynchronous action: the button shows a loading state meanwhile, errors as a toast. */
  onClick?: (e: MouseEvent) => unknown;
};

export function Button({ variant = "secondary", size = "md", block, icon, children, onClick, disabled, type = "button", ...rest }: ButtonProps) {
  const [busy, setBusy] = useState(false);
  const cls = [
    "btn",
    variant === "primary" && "btn-primary",
    variant === "accent" && "btn-accent",
    variant === "danger" && "btn-danger",
    variant === "danger-solid" && "btn-danger-solid",
    variant === "ghost" && "btn-ghost",
    variant === "dashed" && "btn-dashed",
    variant === "coach" && "btn-coach",
    size === "sm" && "btn-sm",
    size === "lg" && "btn-lg",
    block && "btn-block",
    rest.class,
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <button
      {...rest}
      type={type}
      class={cls}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      onClick={async (e) => {
        if (!onClick) return;
        const result = onClick(e as MouseEvent);
        if (result instanceof Promise) {
          setBusy(true);
          try {
            await result;
          } catch (err) {
            toast(errorMessage(err), "error");
          } finally {
            setBusy(false);
          }
        }
      }}
    >
      {variant === "coach" ? <CoachMark /> : icon ? <Icon name={icon} size={18} stroke={2.4} /> : null}
      {busy ? (
        <span>
          <Trans>Please wait …</Trans>
        </span>
      ) : (
        children
      )}
    </button>
  );
}

/** The whistle in front of coach links (`<a class="btn btn-coach">`) and headings such as "For coaches". */
export function CoachMark() {
  return <Icon name="whistle" size={16} stroke={2.4} />;
}

// Toasts --------------------------------------------------------------------------

interface ToastItem {
  id: number;
  text: string;
  kind: "ok" | "error";
}

let toastSeq = 0;
let toastItems: ToastItem[] = [];
const toastListeners = new Set<() => void>();

export function toast(text: string, kind: "ok" | "error" = "ok") {
  const item = { id: ++toastSeq, text, kind };
  toastItems = [...toastItems, item];
  toastListeners.forEach((fn) => fn());
  setTimeout(
    () => {
      toastItems = toastItems.filter((x) => x.id !== item.id);
      toastListeners.forEach((fn) => fn());
    },
    kind === "error" ? 6000 : 3500,
  );
}

export function Toasts() {
  const [, setN] = useState(0);
  useEffect(() => {
    const fn = () => setN((n) => n + 1);
    toastListeners.add(fn);
    return () => void toastListeners.delete(fn);
  }, []);
  return (
    <div class="toasts" role="status" aria-live="polite">
      {toastItems.map((item) => (
        <div key={item.id} class={`toast ${item.kind === "error" ? "error" : ""}`}>
          <Icon name={item.kind === "error" ? "alert" : "check"} size={18} stroke={2.4} />
          <span>{item.text}</span>
        </div>
      ))}
    </div>
  );
}

// Bottom Sheet --------------------------------------------------------------------

/**
 * Take focus out of the sheet before it closes. If a focused input disappears together with the
 * keyboard, the navigation bar otherwise stays shifted in the installed app on iOS.
 */
function blurInside(el: HTMLElement | null) {
  const active = document.activeElement;
  if (el && active instanceof HTMLElement && el.contains(active)) active.blur();
}

let idCounter = 0;

/**
 * An id unique on the page, for label/field and dialog/title pairs. Preact's useId can hand out the same id twice
 * across lazily loaded pages, which tied the sport select's label to a hidden dialog.
 */
export function useUniqueId(): string {
  const ref = useRef<string | null>(null);
  if (ref.current === null) ref.current = `k${++idCounter}`;
  return ref.current;
}

export function Sheet(props: { open: boolean; onClose: () => void; title: string; children: ComponentChildren }) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useUniqueId();
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (props.open && !d.open) d.showModal();
    if (!props.open && d.open) {
      blurInside(d);
      d.close();
    }
  }, [props.open]);
  // Also when the sheet with its input simply disappears: release focus first (see blurInside)
  useEffect(() => () => blurInside(ref.current), []);
  return (
    <dialog
      ref={ref}
      class="sheet"
      aria-labelledby={id}
      onClose={props.onClose}
      onCancel={(e) => {
        e.preventDefault();
        props.onClose();
      }}
      onClick={(e) => {
        if (e.target === ref.current) props.onClose();
      }}
    >
      {props.open ? (
        <div class="sheet-inner">
          <div class="sheet-grip" aria-hidden="true" />
          <div class="sheet-head">
            <h2 id={id}>{props.title}</h2>
            <button type="button" class="icon-btn" aria-label={t`Close`} onClick={props.onClose}>
              <Icon name="x" size={22} />
            </button>
          </div>
          {props.children}
        </div>
      ) : null}
    </dialog>
  );
}

// Confirmation dialog (promise-based) ----------------------------------------------------

interface ConfirmOptions {
  title: string;
  message: ComponentChildren;
  confirmLabel?: string;
  danger?: boolean;
}

let confirmState: (ConfirmOptions & { resolve: (ok: boolean) => void }) | null = null;
let confirmCount = 0;
const confirmListeners = new Set<() => void>();

export function confirmDialog(options: ConfirmOptions): Promise<boolean> {
  return new Promise((resolve) => {
    confirmState = { ...options, resolve };
    confirmCount++;
    confirmListeners.forEach((fn) => fn());
  });
}

export function ConfirmHost() {
  const [, setN] = useState(0);
  useEffect(() => {
    const fn = () => setN((n) => n + 1);
    confirmListeners.add(fn);
    return () => void confirmListeners.delete(fn);
  }, []);
  const state = confirmState;
  const close = (ok: boolean) => {
    // The browser reports "closed" a moment later; by then the next question may be open, which must stay
    if (!state || confirmState !== state) return;
    state.resolve(ok);
    confirmState = null;
    confirmListeners.forEach((fn) => fn());
  };
  return (
    <Sheet key={confirmCount} open={!!state} onClose={() => close(false)} title={state?.title ?? ""}>
      <div class="muted">{state?.message}</div>
      <div class="btn-row">
        <Button onClick={() => close(false)}>
          <Trans>Cancel</Trans>
        </Button>
        <Button variant={state?.danger ? "danger-solid" : "primary"} onClick={() => close(true)}>
          {state?.confirmLabel ?? t`Confirm`}
        </Button>
      </div>
    </Sheet>
  );
}

// Form elements -------------------------------------------------------------------

export function Field(props: { label: string; hint?: ComponentChildren; error?: string | null; children: (id: string) => ComponentChildren }) {
  const id = useUniqueId();
  return (
    <div class="field">
      <label class="field-label" for={id}>
        {props.label}
      </label>
      {props.children(id)}
      {props.error ? <div class="field-error">{props.error}</div> : props.hint ? <div class="field-hint">{props.hint}</div> : null}
    </div>
  );
}

export function TextField(props: {
  label: string;
  value: string;
  onInput: (v: string) => void;
  hint?: ComponentChildren;
  error?: string | null;
  type?: string;
  placeholder?: string;
  autoComplete?: string;
  inputMode?: "numeric" | "text" | "url" | "email";
  maxLength?: number;
  required?: boolean;
}) {
  return (
    <Field label={props.label} hint={props.hint} error={props.error}>
      {(id) => (
        <input
          id={id}
          class="input"
          type={props.type ?? "text"}
          value={props.value}
          placeholder={props.placeholder}
          autoComplete={props.autoComplete ?? "off"}
          inputMode={props.inputMode}
          maxLength={props.maxLength}
          required={props.required}
          aria-invalid={props.error ? "true" : undefined}
          onInput={(e) => props.onInput((e.target as HTMLInputElement).value)}
        />
      )}
    </Field>
  );
}

/**
 * Feedback for a control that saves at once (docs/dev/design.md, Saving): busy while the call runs, then
 * "Saved" with a tick for two seconds; on an error a toast, and the control stays as it was. A promise that
 * resolves to `false` means cancelled.
 */
export function useSaving() {
  const [state, setState] = useState<"idle" | "busy" | "saved">("idle");
  const timer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(timer.current), []);
  const run = async (r: unknown): Promise<void> => {
    if (!(r instanceof Promise)) return;
    clearTimeout(timer.current);
    setState("busy");
    try {
      // false: the person cancelled (e.g. a confirmation), nothing was saved
      if ((await r) === false) return setState("idle");
      setState("saved");
      timer.current = setTimeout(() => setState("idle"), 2000);
    } catch (err) {
      setState("idle");
      toast(errorMessage(err), "error");
    }
  };
  return { busy: state === "busy", saved: state === "saved", run };
}

/** The "Saved" tick of useSaving. */
export function SavedNote({ show }: { show: boolean }) {
  return (
    <span class="saved-note" aria-live="polite">
      {show ? (
        <>
          <Icon name="check" size={14} stroke={2.6} />
          <Trans>Saved</Trans>
        </>
      ) : null}
    </span>
  );
}

/**
 * Small "i" next to a setting or a section heading: opens the explanation in plain language, with an example where
 * it helps (texts in src/help-texts.ts; modules pass their own text). A setting with an info button has no sub text
 * or explanation paragraph next to it (docs/dev/design.md, Info buttons).
 */
export function InfoButton({ topic }: { topic: HelpTopic | HelpText }) {
  const [open, setOpen] = useState(false);
  const help: HelpText = typeof topic === "string" ? HELP[topic]() : topic;
  const title = help.title;
  return (
    <>
      <button type="button" class="icon-btn info-btn" aria-label={t`Explanation: ${title}`} onClick={() => setOpen(true)}>
        <Icon name="info" size={18} />
      </button>
      {open ? (
        <Sheet open onClose={() => setOpen(false)} title={help.title}>
          <p>{help.text}</p>
          {help.example ? (
            <Notice kind="yellow">
              <strong>
                <Trans>Example:</Trans>{" "}
              </strong>
              {help.example}
            </Notice>
          ) : null}
          <Button block onClick={() => setOpen(false)}>
            <Trans>Got it</Trans>
          </Button>
        </Sheet>
      ) : null}
    </>
  );
}

type SwitchProps = { label: ComponentChildren; sub?: ComponentChildren; checked: boolean; onChange: (v: boolean) => unknown; disabled?: boolean };

/** A switch. If onChange returns a promise, it saves at once and shows "Saved" (docs/dev/design.md, Saving); `info` adds an info button. */
export function SwitchRow({ info, ...props }: SwitchProps & { info?: HelpTopic | HelpText }) {
  if (!info) return <SwitchButton {...props} />;
  // The switch is a button itself; the "i" sits next to it
  return (
    <div class="switch-with-info">
      <SwitchButton {...props} />
      <InfoButton topic={info} />
    </div>
  );
}

function SwitchButton(props: SwitchProps) {
  const saving = useSaving();
  return (
    <button
      type="button"
      class="switch-row"
      role="switch"
      aria-checked={props.checked ? "true" : "false"}
      aria-busy={saving.busy ? "true" : undefined}
      disabled={props.disabled || saving.busy}
      onClick={() => void saving.run(props.onChange(!props.checked))}
    >
      <span class="main">
        <span style={{ display: "block", fontWeight: 600 }}>{props.label}</span>
        {props.sub ? <span class="small muted">{props.sub}</span> : null}
      </span>
      <SavedNote show={saving.saved} />
      <span class="switch" aria-hidden="true" />
    </button>
  );
}

/**
 * Choice of a few options. If onChange returns a promise, it saves at once and shows "Saved" below the
 * options; without one it is a filter, a tab or part of a form.
 */
export function Segmented<T extends string>(props: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => unknown; label: string }) {
  const saving = useSaving();
  return (
    <div class="segmented-wrap">
      <div class="segmented" role="group" aria-label={props.label} aria-busy={saving.busy ? "true" : undefined}>
        {props.options.map((o) => (
          <button
            type="button"
            aria-pressed={props.value === o.value ? "true" : "false"}
            disabled={saving.busy}
            onClick={() => {
              if (o.value !== props.value) void saving.run(props.onChange(o.value));
            }}
          >
            {o.label}
          </button>
        ))}
      </div>
      {saving.saved ? <SavedNote show /> : null}
    </div>
  );
}

// States ------------------------------------------------------------------------

export function Spinner({ label }: { label?: string }) {
  return (
    <div role="status">
      <div class="spinner" aria-hidden="true" />
      <span class="sr-only">{label ?? t`Loading …`}</span>
    </div>
  );
}

export function Empty(props: { title: string; children?: ComponentChildren; icon?: IconName }) {
  return (
    <div class="empty">
      {props.icon ? <Icon name={props.icon} size={36} stroke={1.6} /> : null}
      <div class="title">{props.title}</div>
      {props.children ? <div>{props.children}</div> : null}
    </div>
  );
}

export function ErrorBox(props: { error: unknown; onRetry?: () => void }) {
  return (
    <div class="notice warn" role="alert">
      <Icon name="alert" />
      <div class="stack-sm" style={{ flex: 1 }}>
        <span>{errorMessage(props.error)}</span>
        {props.onRetry ? (
          <button type="button" class="link-btn" style={{ color: "inherit", alignSelf: "flex-start" }} onClick={props.onRetry}>
            <Trans>Try again</Trans>
          </button>
        ) : null}
      </div>
    </div>
  );
}

/** A link to the documentation on kabine.dev (shared/site-docs.ts) in a new tab, without referrer. */
export function DocsLink({ href, children }: { href: string; children: ComponentChildren }) {
  return (
    <a class="ext-link small" href={href} target="_blank" rel="noopener noreferrer">
      <Icon name="link" size={16} />
      {children}
    </a>
  );
}

export function Notice(props: { kind?: "info" | "warn" | "yellow"; icon?: IconName; children: ComponentChildren }) {
  return (
    <div class={`notice ${props.kind === "warn" ? "warn" : props.kind === "yellow" ? "yellow" : ""}`}>
      <Icon name={props.icon ?? (props.kind === "warn" ? "alert" : "info")} size={18} />
      <div>{props.children}</div>
    </div>
  );
}

// Status ------------------------------------------------------------------------

/**
 * Second mark at games with "whole team at games": whoever takes part also sees whether they play. Without that
 * setting nothing (only nominated players take part there anyway).
 */
export function SquadPill(props: { allPlayers: boolean; published: boolean; participant: boolean; nominated: boolean; status: ParticipationStatus | null }) {
  if (!props.allPlayers || !props.participant || props.status === "no" || props.status === "inactive") return null;
  if (props.nominated)
    return (
      <span class="pill pill-nominated">
        <Trans>Nominated</Trans>
      </span>
    );
  return props.published ? (
    <span class="pill pill-muted">
      <Trans>Not nominated</Trans>
    </span>
  ) : (
    <span class="pill pill-muted">
      <Trans>Squad follows</Trans>
    </span>
  );
}

export function StatusPill(props: { status: ParticipationStatus | null; late?: boolean; nominated?: boolean; game?: boolean; optional?: boolean }) {
  const { status } = props;
  // Optional training without acceptance: neither open nor declined
  if (props.optional && (status === "open" || status === "no"))
    return (
      <span class="pill pill-muted">
        <Trans context="training">Optional</Trans>
      </span>
    );
  if (status === "yes")
    return (
      <span class="pill pill-yes">
        <Trans>Accepted</Trans>
      </span>
    );
  if (status === "no")
    return props.late ? (
      <span class="pill pill-late">
        <Trans>Declined at short notice</Trans>
      </span>
    ) : (
      <span class="pill pill-no">
        <Trans>Declined</Trans>
      </span>
    );
  if (status === "standing")
    return (
      <span class="pill pill-muted">
        <Trans>Away long-term</Trans>
      </span>
    );
  if (status === "inactive")
    return (
      <span class="pill pill-muted">
        <Trans>Inactive</Trans>
      </span>
    );
  if (props.game && props.nominated)
    return (
      <span class="pill pill-nominated">
        <Trans>Nominated</Trans>
      </span>
    );
  if (status === "open")
    return (
      <span class="pill pill-open">
        <Trans context="participation">Open</Trans>
      </span>
    );
  return null;
}

export function Avatar(props: { name: string; coach?: boolean; src?: string | null; size?: number }) {
  const style = props.size ? { width: `${props.size}px`, height: `${props.size}px`, fontSize: `${Math.round(props.size * 0.4)}px` } : undefined;
  return (
    <div class={`avatar ${props.coach ? "coach" : ""}`} style={style} aria-hidden="true">
      {props.src ? <img src={props.src} alt="" loading="lazy" decoding="async" /> : props.name.trim().charAt(0).toUpperCase() || "?"}
    </div>
  );
}

export function useDocumentTitle(title: string) {
  useEffect(() => {
    document.title = title ? `${title} · ${clubName()}` : clubName();
  }, [title]);
}


export async function copyText(text: string, done?: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    toast(done ?? t`Copied.`);
  } catch {
    toast(t`Copying not possible. Please select the text.`, "error");
  }
}

/** Share via the device's share menu; without url the link is already in the text. Without a share menu it is copied. */
export async function shareLink(title: string, text: string, url: string): Promise<void> {
  if (navigator.share) {
    try {
      await navigator.share(url ? { title, text, url } : { title, text });
      return;
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
    }
  }
  await copyText(url || text);
}
