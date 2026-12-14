"use client";
import { useEffect, useState, type FormEvent } from "react";
import useSWR from "swr";
import { api, swrFetcher } from "@/lib/api";
import { Badge, Button, Modal, Spinner } from "@/components/ui";
import { ErrorLine, PageHeader, Section } from "@/components/factory/FactoryUI";
import {
  BRANDING_SIZES,
  FACTORY_API,
  errMsg,
  fieldCls,
  formatDate,
  humanize,
  labelCls,
  useFactoryMe,
  type BrandingTemplate,
} from "@/lib/factory";

interface Settings {
  monthly_budget_cents: number;
  ai_budget_cents: number;
  storage_limit_gb: number;
  max_download_concurrency: number;
  max_download_gb_per_day: number;
  pause_optional_when_over_budget: boolean;
  storage_driver: string;
  local_root: string | null;
}

interface Roles {
  roles: string[];
  grants: Array<{ user_id: string; email: string; username: string | null; role: string; granted_at: string }>;
}

const dollars = (cents: number) => (Number(cents || 0) / 100).toFixed(2);
const toCents = (d: string) => Math.max(0, Math.round((Number(d) || 0) * 100));

export default function FactorySettingsPage() {
  const perms = useFactoryMe();
  const { data, error, isLoading, mutate } = useSWR<Settings>(`${FACTORY_API}/settings`, swrFetcher);
  const [f, setF] = useState({
    monthly: "0",
    ai: "0",
    storage: "1",
    concurrency: "1",
    gbPerDay: "1",
    pause: false,
  });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (!data) return;
    setF({
      monthly: dollars(data.monthly_budget_cents),
      ai: dollars(data.ai_budget_cents),
      storage: String(data.storage_limit_gb ?? 1),
      concurrency: String(data.max_download_concurrency ?? 1),
      gbPerDay: String(data.max_download_gb_per_day ?? 1),
      pause: !!data.pause_optional_when_over_budget,
    });
  }, [data]);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr("");
    setSaved(false);
    try {
      await api.put(`${FACTORY_API}/settings`, {
        monthly_budget_cents: toCents(f.monthly),
        ai_budget_cents: toCents(f.ai),
        storage_limit_gb: Math.max(1, Math.round(Number(f.storage) || 1)),
        max_download_concurrency: Math.min(8, Math.max(1, Math.round(Number(f.concurrency) || 1))),
        max_download_gb_per_day: Math.max(1, Math.round(Number(f.gbPerDay) || 1)),
        pause_optional_when_over_budget: f.pause,
      });
      setSaved(true);
      void mutate();
    } catch (e2) {
      setErr(errMsg(e2));
    } finally {
      setBusy(false);
    }
  };

  const ro = !perms.isAdmin;

  return (
    <div className="px-6 py-6">
      <PageHeader title="Factory Settings" subtitle="Budgets, storage and download limits. Only network admins can change these." />
      {error ? <ErrorLine>{errMsg(error)}</ErrorLine> : null}
      {isLoading && !data ? (
        <div className="grid place-items-center py-16">
          <Spinner />
        </div>
      ) : (
        <div className="grid gap-5 xl:grid-cols-2">
          <Section title="Budgets & limits">
            <form onSubmit={save} className="space-y-4">
              <fieldset disabled={ro} className="grid grid-cols-2 gap-3">
                <label>
                  <span className={labelCls}>Monthly budget (USD)</span>
                  <input className={fieldCls} type="number" min={0} step="0.01" value={f.monthly} onChange={(e) => setF({ ...f, monthly: e.target.value })} />
                </label>
                <label>
                  <span className={labelCls}>AI budget (USD / month)</span>
                  <input className={fieldCls} type="number" min={0} step="0.01" value={f.ai} onChange={(e) => setF({ ...f, ai: e.target.value })} />
                </label>
                <label>
                  <span className={labelCls}>Storage limit (GB)</span>
                  <input className={fieldCls} type="number" min={1} value={f.storage} onChange={(e) => setF({ ...f, storage: e.target.value })} />
                </label>
                <label>
                  <span className={labelCls}>Max concurrent downloads (1–8)</span>
                  <input className={fieldCls} type="number" min={1} max={8} value={f.concurrency} onChange={(e) => setF({ ...f, concurrency: e.target.value })} />
                </label>
                <label>
                  <span className={labelCls}>Max download per day (GB)</span>
                  <input className={fieldCls} type="number" min={1} value={f.gbPerDay} onChange={(e) => setF({ ...f, gbPerDay: e.target.value })} />
                </label>
                <label className="flex items-end gap-2 pb-2 text-sm">
                  <input type="checkbox" checked={f.pause} onChange={(e) => setF({ ...f, pause: e.target.checked })} />
                  Pause optional work when over budget
                </label>
              </fieldset>
              <div className="rounded-md border border-itv-border bg-itv-bg px-3 py-2 text-xs text-itv-muted">
                Storage driver: <span className="font-mono text-itv-text">{data?.storage_driver ?? "—"}</span>
                {data?.local_root ? (
                  <>
                    {" "}
                    · root <span className="font-mono text-itv-text">{data.local_root}</span>
                  </>
                ) : null}
                <span className="block text-itv-faint">Set by server environment; not editable here.</span>
              </div>
              <ErrorLine>{err}</ErrorLine>
              {perms.isAdmin ? (
                <div className="flex items-center gap-3">
                  <Button type="submit" size="sm" isLoading={busy}>
                    Save settings
                  </Button>
                  {saved ? <span className="text-xs text-itv-success">Saved.</span> : null}
                </div>
              ) : null}
            </form>
          </Section>

          {perms.isAdmin ? <RolesSection /> : null}
        </div>
      )}
      <div className="mt-5">
        <BrandingSection canEdit={perms.canApprove} />
      </div>
    </div>
  );
}

function RolesSection() {
  const { data, error, mutate } = useSWR<Roles>(`${FACTORY_API}/roles`, swrFetcher);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("acquisition_manager");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const grant = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr("");
    try {
      await api.post(`${FACTORY_API}/roles`, { email: email.trim(), role });
      setEmail("");
      void mutate();
    } catch (e2) {
      setErr(errMsg(e2));
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (userId: string, r: string, who: string) => {
    if (!confirm(`Revoke ${humanize(r)} from ${who}?`)) return;
    try {
      await api.delete(`${FACTORY_API}/roles/${userId}/${r}`);
      void mutate();
    } catch (e2) {
      setErr(errMsg(e2));
    }
  };

  return (
    <Section title="Factory roles">
      <p className="mb-3 text-xs text-itv-muted">
        Platform super admins hold every factory role. Other staff can read; writes need a grant here.
      </p>
      <form onSubmit={grant} className="mb-4 flex flex-wrap items-end gap-2">
        <label className="min-w-[200px] flex-1">
          <span className={labelCls}>User email</span>
          <input className={fieldCls} type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label>
          <span className={labelCls}>Role</span>
          <select className={fieldCls} value={role} onChange={(e) => setRole(e.target.value)}>
            {(data?.roles ?? []).map((r) => (
              <option key={r} value={r}>
                {humanize(r)}
              </option>
            ))}
          </select>
        </label>
        <Button type="submit" size="sm" isLoading={busy}>
          Grant
        </Button>
      </form>
      {error ? <ErrorLine>{errMsg(error)}</ErrorLine> : null}
      <ErrorLine>{err}</ErrorLine>
      <table className="mt-2 w-full text-sm">
        <thead className="text-left text-[11px] uppercase tracking-wide text-itv-muted">
          <tr>
            <th className="pb-2 font-medium">User</th>
            <th className="pb-2 font-medium">Role</th>
            <th className="pb-2 font-medium">Granted</th>
            <th className="pb-2" />
          </tr>
        </thead>
        <tbody className="divide-y divide-itv-border">
          {(data?.grants ?? []).map((g) => (
            <tr key={`${g.user_id}-${g.role}`}>
              <td className="py-1.5">
                <p>{g.email}</p>
                {g.username ? <p className="text-xs text-itv-muted">{g.username}</p> : null}
              </td>
              <td className="py-1.5">{humanize(g.role)}</td>
              <td className="py-1.5 text-xs text-itv-muted">{formatDate(g.granted_at)}</td>
              <td className="py-1.5 text-right">
                <Button size="sm" variant="ghost" onClick={() => void revoke(g.user_id, g.role, g.email)}>
                  Revoke
                </Button>
              </td>
            </tr>
          ))}
          {data && !data.grants.length && (
            <tr>
              <td colSpan={4} className="py-3 text-itv-muted">
                No grants yet.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </Section>
  );
}

// ─── branding templates ───
interface BrandingForm {
  name: string;
  intro_text: string;
  outro_text: string;
  intro_seconds: string;
  outro_seconds: string;
  background_color: string;
  text_color: string;
  size: string;
  burn_captions: boolean;
  normalize_audio: boolean;
  is_default: boolean;
}

const EMPTY_BRANDING: BrandingForm = {
  name: "",
  intro_text: "",
  outro_text: "",
  intro_seconds: "3",
  outro_seconds: "4",
  background_color: "#000000",
  text_color: "#ffffff",
  size: "1280x720",
  burn_captions: true,
  normalize_audio: true,
  is_default: false,
};

const HEX = /^#[0-9a-fA-F]{6}$/;

function toForm(t: BrandingTemplate): BrandingForm {
  return {
    name: t.name,
    intro_text: t.intro_text ?? "",
    outro_text: t.outro_text ?? "",
    intro_seconds: String(Number(t.intro_seconds ?? 0)),
    outro_seconds: String(Number(t.outro_seconds ?? 0)),
    background_color: HEX.test(t.background_color) ? t.background_color : "#000000",
    text_color: HEX.test(t.text_color) ? t.text_color : "#ffffff",
    size: `${t.output_width}x${t.output_height}`,
    burn_captions: !!t.burn_captions,
    normalize_audio: !!t.normalize_audio,
    is_default: !!t.is_default,
  };
}

function BrandingSection({ canEdit }: { canEdit: boolean }) {
  const { data, error, mutate } = useSWR<BrandingTemplate[]>(`${FACTORY_API}/branding`, swrFetcher);
  const [editing, setEditing] = useState<BrandingTemplate | "new" | null>(null);

  return (
    <Section
      title="Branding templates"
      actions={
        canEdit ? (
          <Button size="sm" variant="subtle" onClick={() => setEditing("new")}>
            New template
          </Button>
        ) : null
      }
    >
      <p className="mb-3 text-xs text-itv-muted">
        Intro/outro cards, output size, captions and loudness applied when an episode renders. A series uses its own template, or the default.
        {canEdit ? "" : " Only production managers and network admins can change these."}
      </p>
      {error ? <ErrorLine>{errMsg(error)}</ErrorLine> : null}
      {!data && !error ? (
        <div className="grid place-items-center py-6">
          <Spinner />
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-sm">
            <thead className="text-left text-[11px] uppercase tracking-wide text-itv-muted">
              <tr>
                <th className="pb-2 font-medium">Name</th>
                <th className="pb-2 font-medium">Intro / outro</th>
                <th className="pb-2 font-medium">Colours</th>
                <th className="pb-2 font-medium">Output</th>
                <th className="pb-2 font-medium">Audio / captions</th>
                <th className="pb-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-itv-border">
              {(data ?? []).map((t) => (
                <tr key={t.id} className="align-top">
                  <td className="py-2">
                    <p className="font-medium">{t.name}</p>
                    {t.is_default ? <Badge tone="accent">Default</Badge> : null}
                  </td>
                  <td className="py-2 text-xs">
                    <p>
                      <span className="text-itv-muted">Intro {Number(t.intro_seconds)}s:</span> {t.intro_text || "—"}
                    </p>
                    <p>
                      <span className="text-itv-muted">Outro {Number(t.outro_seconds)}s:</span> {t.outro_text || "—"}
                    </p>
                  </td>
                  <td className="py-2">
                    {HEX.test(t.background_color) && HEX.test(t.text_color) ? (
                      <span
                        className="inline-block rounded border border-itv-border px-2 py-1 text-xs font-medium"
                        style={{ background: t.background_color, color: t.text_color }}
                      >
                        Aa
                      </span>
                    ) : null}
                    <p className="mt-1 font-mono text-[11px] text-itv-muted">
                      {t.background_color} / {t.text_color}
                    </p>
                  </td>
                  <td className="py-2 text-xs tabular-nums">
                    {t.output_width}×{t.output_height}
                  </td>
                  <td className="py-2 text-xs">
                    <p>{t.normalize_audio ? "Loudness normalized" : "Audio as-is"}</p>
                    <p>{t.burn_captions ? "Captions burned in" : "Captions as files only"}</p>
                  </td>
                  <td className="py-2 text-right">
                    {canEdit ? (
                      <Button size="sm" variant="ghost" onClick={() => setEditing(t)}>
                        Edit
                      </Button>
                    ) : null}
                  </td>
                </tr>
              ))}
              {data && !data.length ? (
                <tr>
                  <td colSpan={6} className="py-3 text-itv-muted">
                    No templates yet. Renders need a template or a default.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      )}
      {canEdit ? (
        <BrandingModal
          key={editing === "new" ? "new" : editing?.id ?? "closed"}
          template={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void mutate();
          }}
        />
      ) : null}
    </Section>
  );
}

function BrandingModal({
  template,
  onClose,
  onSaved,
}: {
  template: BrandingTemplate | "new" | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const isNew = template === "new";
  const [f, setF] = useState<BrandingForm>(() => (template && template !== "new" ? toForm(template) : EMPTY_BRANDING));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const set = <K extends keyof BrandingForm>(k: K, v: BrandingForm[K]) => setF((p) => ({ ...p, [k]: v }));

  const save = async (e: FormEvent) => {
    e.preventDefault();
    const [w, h] = f.size.split("x").map(Number);
    const intro = Number(f.intro_seconds);
    const outro = Number(f.outro_seconds);
    if (f.name.trim().length < 2) return setErr("Name must be at least 2 characters");
    if (!Number.isFinite(intro) || intro < 0 || intro > 15) return setErr("Intro seconds must be between 0 and 15");
    if (!Number.isFinite(outro) || outro < 0 || outro > 20) return setErr("Outro seconds must be between 0 and 20");
    if (!HEX.test(f.background_color) || !HEX.test(f.text_color)) return setErr("Colours must be #RRGGBB");
    const body = {
      name: f.name.trim(),
      intro_text: f.intro_text.trim() || null,
      outro_text: f.outro_text.trim() || null,
      intro_seconds: intro,
      outro_seconds: outro,
      background_color: f.background_color,
      text_color: f.text_color,
      output_width: w,
      output_height: h,
      burn_captions: f.burn_captions,
      normalize_audio: f.normalize_audio,
      is_default: f.is_default,
    };
    setBusy(true);
    setErr("");
    try {
      if (isNew) await api.post(`${FACTORY_API}/branding`, body);
      else if (template) await api.patch(`${FACTORY_API}/branding/${template.id}`, body);
      onSaved();
    } catch (e2) {
      setErr(errMsg(e2));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={template !== null} onOpenChange={(o) => !o && onClose()} title={isNew ? "New branding template" : "Edit branding template"} className="max-w-xl">
      <form onSubmit={save} className="space-y-3">
        <label className="block">
          <span className={labelCls}>Name</span>
          <input className={fieldCls} required minLength={2} maxLength={120} value={f.name} onChange={(e) => set("name", e.target.value)} />
        </label>
        <div className="grid grid-cols-[1fr_110px] gap-3">
          <label>
            <span className={labelCls}>Intro text</span>
            <input className={fieldCls} maxLength={200} value={f.intro_text} onChange={(e) => set("intro_text", e.target.value)} />
          </label>
          <label>
            <span className={labelCls}>Intro sec (0–15)</span>
            <input className={fieldCls} type="number" min={0} max={15} step="0.5" value={f.intro_seconds} onChange={(e) => set("intro_seconds", e.target.value)} />
          </label>
          <label>
            <span className={labelCls}>Outro text</span>
            <input className={fieldCls} maxLength={200} value={f.outro_text} onChange={(e) => set("outro_text", e.target.value)} />
          </label>
          <label>
            <span className={labelCls}>Outro sec (0–20)</span>
            <input className={fieldCls} type="number" min={0} max={20} step="0.5" value={f.outro_seconds} onChange={(e) => set("outro_seconds", e.target.value)} />
          </label>
        </div>
        <div className="grid grid-cols-3 gap-3">
          <label>
            <span className={labelCls}>Background</span>
            <input
              className="h-10 w-full cursor-pointer rounded-md border border-itv-border bg-itv-bg p-1"
              type="color"
              value={f.background_color}
              onChange={(e) => set("background_color", e.target.value)}
            />
          </label>
          <label>
            <span className={labelCls}>Text colour</span>
            <input
              className="h-10 w-full cursor-pointer rounded-md border border-itv-border bg-itv-bg p-1"
              type="color"
              value={f.text_color}
              onChange={(e) => set("text_color", e.target.value)}
            />
          </label>
          <label>
            <span className={labelCls}>Output size</span>
            <select className={fieldCls} value={f.size} onChange={(e) => set("size", e.target.value)}>
              {BRANDING_SIZES.map((s) => (
                <option key={s.w} value={`${s.w}x${s.h}`}>
                  {s.w}×{s.h}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div
          className="grid h-20 place-items-center rounded-md border border-itv-border px-3 text-center text-sm font-medium"
          style={{ background: f.background_color, color: f.text_color }}
        >
          {f.intro_text || f.name || "Preview"}
        </div>
        <div className="flex flex-wrap gap-4 text-sm">
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={f.burn_captions} onChange={(e) => set("burn_captions", e.target.checked)} />
            Burn in captions
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={f.normalize_audio} onChange={(e) => set("normalize_audio", e.target.checked)} />
            Normalize loudness
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={f.is_default} onChange={(e) => set("is_default", e.target.checked)} />
            Default template
          </label>
        </div>
        <ErrorLine>{err}</ErrorLine>
        <div className="flex justify-end gap-2">
          <Button type="button" size="sm" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" size="sm" isLoading={busy}>
            {isNew ? "Create template" : "Save template"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
