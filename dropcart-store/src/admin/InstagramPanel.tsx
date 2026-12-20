import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type RefObject } from "react";
import {
  BarChart3, CalendarDays, Camera, Check, Clock3, Eye, Film, Heart, Image as ImageIcon, MessageSquareText, Pause, Play, Plus, RefreshCw, Send, ShieldCheck, Trash2, Upload, X, Zap,
} from "lucide-react";
import "./InstagramPanel.css";

/* ---------- types (what the ig-bot service returns) ---------- */
type Reel = { pk: string; code: string; kind?: "reel" | "photo" | "carousel" | "video" | "post"; url: string; caption: string; thumbnail: string | null; taken_at: number; views: number; likes: number; comments: number; actions: number; rules: number };
type Rule = {
  id: number; name: string; reel_pk: string; keywords: string[]; match_mode: "contains" | "exact"; reply_enabled: boolean; reply_templates: string[];
  dm_enabled: boolean; dm_template: string; only_new: boolean; enabled: boolean; replies_sent: number; dms_sent: number;
};
type Post = { id: number; original_name: string; caption: string; scheduled_at: number; status: "scheduled" | "posting" | "posted" | "failed" | "cancelled"; result_url: string | null; error: string | null };
type Status = {
  connected: boolean; username: string; error: string; needs_code: boolean; paused: boolean; cooldown_seconds: number; in_active_hours: boolean;
  today: { comments: number; dms: number; posts: number }; limits: { comments: number; dms: number }; settings: Record<string, string>;
};
type Activity = { id: number; at: number; kind: string; status: string; username: string | null; detail: string | null; reel_pk: string | null };
type Analysis = {
  reel: Reel; engagement_rate: number | null; comment_rate: number | null; like_rate: number | null; sampled_comments: number; questions: number; buying_intent: number;
  unique_commenters: number; repeat_commenters: number; top_words: { word: string; count: number }[]; comments_by_hour: number[];
  top_comments: { username: string; text: string; likes: number }[]; automation: { replies_sent: number; dms_sent: number }; hints: string[];
};
type Section = "reels" | "automation" | "schedule" | "analyzer" | "safety";

/* ---------- helpers ---------- */
async function bot<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api/admin/instagram${path}`, {
    ...init,
    credentials: "same-origin",
    headers: { ...(init?.body && !(init.body instanceof FormData) ? { "Content-Type": "application/json" } : {}), ...init?.headers },
  });
  const text = await response.text();
  let data: unknown = {};
  try { data = text ? JSON.parse(text) : {}; } catch { /* not JSON */ }
  if (!response.ok) throw new Error((data as { error?: string }).error ?? `Request failed (${response.status})`);
  return data as T;
}
const KIND_LABELS: Record<string, string> = { reel: "Reel", photo: "Photo", carousel: "Carousel", video: "Video", post: "Post" };
const kindLabel = (m: Reel) => KIND_LABELS[m.kind ?? "reel"] ?? "Post";
const hasViews = (m: Reel) => !m.kind || m.kind === "reel" || m.kind === "video"; // Instagram gives no view count for photos
const compact = (n: number) => new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(n);
const when = (unix: number) => new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short" }).format(new Date(unix * 1000));
const ago = (unix: number) => {
  const s = Math.max(1, Math.floor(Date.now() / 1000 - unix));
  if (s < 90) return `${s}s ago`;
  if (s < 5400) return `${Math.round(s / 60)}m ago`;
  if (s < 129600) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
};
const render = (template: string, link: string) => template.replace(/\{username\}/g, "priya_s").replace(/\{name\}/g, "Priya").replace(/\{link\}/g, link || "https://your-store.com");

function useBot<T>(path: string, every = 0) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const load = useCallback(async () => {
    try { setData(await bot<T>(path)); setError(""); } catch (e) { setError(e instanceof Error ? e.message : "Failed"); } finally { setLoading(false); }
  }, [path]);
  useEffect(() => {
    setLoading(true);
    void load();
    if (!every) return;
    const timer = window.setInterval(() => { void load(); }, every);
    return () => window.clearInterval(timer);
  }, [load, every]);
  return { data, error, loading, reload: load };
}

function Thumb({ src, className = "" }: { src: string | null; className?: string }) {
  const [failed, setFailed] = useState(false);
  if (!src || failed) return <div className={`ig-thumb ig-thumb-empty ${className}`}><Film size={22} /></div>;
  return <img className={`ig-thumb ${className}`} src={src} alt="" referrerPolicy="no-referrer" loading="lazy" onError={() => setFailed(true)} />;
}

/* ---------- the panel ---------- */
export function InstagramPanel() {
  const [section, setSection] = useState<Section>("reels");
  const [analyzePk, setAnalyzePk] = useState<string>();
  const [editor, setEditor] = useState<{ rule?: Rule; reelPk?: string } | null>(null);
  const status = useBot<Status>("/status", 10_000);
  const reels = useBot<{ items: Reel[] }>("/reels");
  const rules = useBot<{ items: Rule[] }>("/rules", 20_000);
  const feed = useBot<{ items: Reel[] }>("/feed");
  const reelList = reels.data?.items ?? [];
  const postList = feed.data?.items ?? [];
  const mediaList = useMemo(() => [...reelList, ...postList].sort((a, b) => b.taken_at - a.taken_at), [reelList, postList]);

  const sections: { id: Section; label: string; icon: typeof Camera }[] = [
    { id: "reels", label: "Reels & posts", icon: Film },
    { id: "automation", label: "Automation", icon: Zap },
    { id: "schedule", label: "Schedule", icon: CalendarDays },
    { id: "analyzer", label: "Analyzer", icon: BarChart3 },
    { id: "safety", label: "Safety & log", icon: ShieldCheck },
  ];

  const togglePause = async () => { await bot("/pause", { method: "POST", body: JSON.stringify({ paused: !status.data?.paused }) }); void status.reload(); };

  if (status.error && !status.data) return <div className="bd-content"><SetupCard message={status.error} onRetry={() => { void status.reload(); }} /></div>;
  const s = status.data;

  return <div className="bd-content ig">
    <header className="ig-hero">
      <div className="ig-hero-main">
        <span className="ig-logo"><Camera size={22} /></span>
        <div>
          <h2>Instagram automation</h2>
          <p>{s?.connected ? <><i className="ig-dot on" /> Connected as <b>@{s.username}</b></> : <><i className="ig-dot" /> Not connected</>}</p>
        </div>
      </div>
      <div className="ig-hero-meters">
        <Meter label="Replies today" value={s?.today.comments ?? 0} max={s?.limits.comments ?? 0} />
        <Meter label="DMs today" value={s?.today.dms ?? 0} max={s?.limits.dms ?? 0} />
      </div>
      <button className={`bd-button ${s?.paused ? "primary" : "secondary"} ig-pause`} onClick={() => { void togglePause(); }}>{s?.paused ? <><Play size={15} /> Resume automation</> : <><Pause size={15} /> Pause automation</>}</button>
    </header>

    {s && !s.connected && <div className="ig-alert bad"><div><b>Instagram is not connected.</b><span>{s.error || "The bot could not log in."}</span></div><button className="bd-button secondary compact" onClick={() => { void bot("/login", { method: "POST" }).then(() => status.reload()); }}><RefreshCw size={14} /> Reconnect</button></div>}
    {s?.needs_code && <CodeForm onDone={() => { void status.reload(); }} />}
    {s && s.cooldown_seconds > 0 && <div className="ig-alert warn"><div><b>Automation is cooling down for {Math.ceil(s.cooldown_seconds / 60)} more minutes.</b><span>Instagram asked the bot to slow down, so it paused itself to protect your account.</span></div></div>}
    {s && s.paused && <div className="ig-alert warn"><div><b>Automation is paused.</b><span>No comments or DMs are sent, and scheduled reels wait, until you resume.</span></div></div>}

    <nav className="ig-tabs" aria-label="Instagram sections">{sections.map(({ id, label, icon: Icon }) => <button key={id} className={section === id ? "active" : ""} onClick={() => setSection(id)}><Icon size={16} />{label}</button>)}</nav>

    {section === "reels" && <ReelsView reels={reelList} posts={postList} reelsState={{ loading: reels.loading, error: reels.error }} postsState={{ loading: feed.loading, error: feed.error }}
      onRefresh={(tab) => { const list = tab === "reels" ? reels : feed; void bot(tab === "reels" ? "/reels?refresh=1" : "/feed?refresh=1").catch(() => undefined).then(() => list.reload()); }}
      onRule={(pk) => setEditor({ reelPk: pk })} onAnalyze={(pk) => { setAnalyzePk(pk); setSection("analyzer"); }} />}
    {section === "automation" && <AutomationView rules={rules.data?.items ?? []} reels={mediaList} loading={rules.loading} error={rules.error} reload={() => { void rules.reload(); }}
      onNew={() => setEditor({})} onEdit={(rule) => setEditor({ rule })} />}
    {section === "schedule" && <ScheduleView />}
    {section === "analyzer" && <AnalyzerView reels={mediaList} initial={analyzePk} onRule={(pk) => setEditor({ reelPk: pk })} />}
    {section === "safety" && s && <SafetyView status={s} reload={() => { void status.reload(); }} />}

    {editor && <RuleEditor rule={editor.rule} initialReel={editor.reelPk} reels={mediaList} link={s?.settings.store_link ?? ""} onClose={() => setEditor(null)} onSaved={() => { setEditor(null); void rules.reload(); void reels.reload(); void feed.reload(); setSection("automation"); }} />}
  </div>;
}

function Meter({ label, value, max }: { label: string; value: number; max: number }) {
  const pct = max ? Math.min(100, (value / max) * 100) : 0;
  return <div className="ig-meter"><span>{label}</span><b>{value}<small> / {max}</small></b><div><i style={{ width: `${pct}%` }} className={pct > 85 ? "hot" : ""} /></div></div>;
}

function SetupCard({ message, onRetry }: { message: string; onRetry: () => void }) {
  return <div className="ig-setup">
    <span className="ig-logo big"><Camera size={28} /></span>
    <h2>Connect your Instagram bot</h2>
    <p className="ig-setup-msg">{message}</p>
    <ol>
      <li>Start the <b>ig-bot</b> service (see <code>ig-bot/README.md</code>) on your PC or a server.</li>
      <li>On Render, add <code>IG_BOT_TOKEN</code>, the same secret that is in the bot's <code>.env</code>.</li>
      <li>The bot finds your store by itself and this page connects within a minute.</li>
    </ol>
    <button className="bd-button primary" onClick={onRetry}><RefreshCw size={15} /> Check again</button>
  </div>;
}

function CodeForm({ onDone }: { onDone: () => void }) {
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    try { await bot("/challenge", { method: "POST", body: JSON.stringify({ code }) }); setCode(""); onDone(); } catch (e) { setError(e instanceof Error ? e.message : "Failed"); }
  };
  return <form className="ig-alert warn" onSubmit={(event) => { void submit(event); }}>
    <div><b>Instagram sent a security code.</b><span>Enter the code from your email or SMS so the bot can finish logging in.</span>{error && <em>{error}</em>}</div>
    <div className="ig-code"><input inputMode="numeric" maxLength={8} placeholder="123456" value={code} onChange={(e) => setCode(e.target.value)} /><button className="bd-button primary compact">Send code</button></div>
  </form>;
}

/* ---------- reels & posts ---------- */
type ListState = { loading: boolean; error: string };
function ReelsView({ reels, posts, reelsState, postsState, onRefresh, onRule, onAnalyze }: { reels: Reel[]; posts: Reel[]; reelsState: ListState; postsState: ListState; onRefresh: (tab: "reels" | "posts") => void; onRule: (pk: string) => void; onAnalyze: (pk: string) => void }) {
  const [tab, setTab] = useState<"reels" | "posts">("reels");
  const items = tab === "reels" ? reels : posts;
  const { loading, error } = tab === "reels" ? reelsState : postsState;
  return <section>
    <div className="ig-section-head"><div><h3>{tab === "reels" ? "Your reels" : "Your posts"}</h3><p>{tab === "reels" ? "Loaded straight from your Instagram account. No links to paste." : "Photos, carousels and normal videos from your profile. Reels are in the Reels tab."}</p></div><button className="bd-button secondary compact" onClick={() => onRefresh(tab)}><RefreshCw size={14} /> Refresh</button></div>
    <div className="ig-seg ig-subtabs" role="tablist" aria-label="Content type">
      <button type="button" role="tab" aria-selected={tab === "reels"} className={tab === "reels" ? "on" : ""} onClick={() => setTab("reels")}><Film size={13} /> Reels<small>{reels.length}</small></button>
      <button type="button" role="tab" aria-selected={tab === "posts"} className={tab === "posts" ? "on" : ""} onClick={() => setTab("posts")}><ImageIcon size={13} /> Posts<small>{posts.length}</small></button>
    </div>
    {loading ? <div className="bd-state">Loading your {tab}…</div> : error ? <div className="bd-state error">{error}</div> : !items.length ? <div className="bd-state">No {tab} found on this account yet.</div> :
      <div className="ig-reel-grid">{items.map((item) => <article className="ig-reel" key={item.pk}>
        <a className="ig-reel-img" href={item.url} target="_blank" rel="noreferrer"><Thumb src={item.thumbnail} />{hasViews(item) && <span className="ig-views"><Eye size={12} /> {compact(item.views)}</span>}{tab === "posts" && <span className="ig-kind-badge">{kindLabel(item)}</span>}{item.rules > 0 && <span className="ig-auto"><Zap size={11} /> Auto</span>}</a>
        <p className="ig-cap">{item.caption || "No caption"}</p>
        <div className="ig-stats"><span><Heart size={12} /> {compact(item.likes)}</span><span><MessageSquareText size={12} /> {compact(item.comments)}</span><small>{ago(item.taken_at)}</small></div>
        <div className="ig-reel-actions"><button className="bd-button primary compact" onClick={() => onRule(item.pk)}><Zap size={13} /> Automate</button><button className="bd-button secondary compact" onClick={() => onAnalyze(item.pk)}><BarChart3 size={13} /> Analyze</button></div>
      </article>)}</div>}
  </section>;
}

/* ---------- automation ---------- */
function AutomationView({ rules, reels, loading, error, reload, onNew, onEdit }: { rules: Rule[]; reels: Reel[]; loading: boolean; error: string; reload: () => void; onNew: () => void; onEdit: (rule: Rule) => void }) {
  const toggle = async (rule: Rule) => { await bot(`/rules/${rule.id}`, { method: "PATCH", body: JSON.stringify({ enabled: !rule.enabled }) }); reload(); };
  const remove = async (rule: Rule) => { if (window.confirm(`Delete the rule "${rule.name}"?`)) { await bot(`/rules/${rule.id}`, { method: "DELETE" }); reload(); } };
  return <section>
    <div className="ig-section-head"><div><h3>Comment & DM rules</h3><p>Each reel or post can have its own keywords, replies and DM message. A specific rule wins over "All reels".</p></div><button className="bd-button primary" onClick={onNew}><Plus size={15} /> New rule</button></div>
    {loading ? <div className="bd-state">Loading rules…</div> : error ? <div className="bd-state error">{error}</div> : !rules.length ? <div className="ig-empty"><Zap size={26} /><h4>No rules yet</h4><p>Create a rule to auto-reply to comments like "price?" and send the buyer a DM with your store link.</p><button className="bd-button primary" onClick={onNew}><Plus size={15} /> Create your first rule</button></div> :
      <div className="ig-rules">{rules.map((rule) => {
        const reel = reels.find((r) => r.pk === rule.reel_pk);
        return <article className={`ig-rule ${rule.enabled ? "" : "off"}`} key={rule.id}>
          <div className="ig-rule-target">{rule.reel_pk === "*" ? <div className="ig-thumb ig-thumb-all"><Film size={20} /></div> : <Thumb src={reel?.thumbnail ?? null} />}<small>{rule.reel_pk === "*" ? "All reels" : reel ? (hasViews(reel) ? `${compact(reel.views)} views` : kindLabel(reel)) : "Reel"}</small></div>
          <div className="ig-rule-body">
            <header><h4>{rule.name}</h4><label className="bd-switch-row ig-mini-switch"><input type="checkbox" checked={rule.enabled} onChange={() => { void toggle(rule); }} /><span className="bd-switch" aria-hidden="true" /><span className="sr-only">Enabled</span></label></header>
            <div className="ig-keywords">{rule.keywords.length ? rule.keywords.map((k) => <span key={k}>{k}</span>) : <em>every comment</em>}{rule.keywords.length > 0 && <small>{rule.match_mode === "exact" ? "exact match" : "contains"}</small>}</div>
            <div className="ig-rule-meta">
              {rule.reply_enabled && <span className="bd-chip ok"><MessageSquareText size={12} /> {rule.reply_templates.length} repl{rule.reply_templates.length === 1 ? "y" : "ies"}</span>}
              {rule.dm_enabled && <span className="bd-chip ok"><Send size={12} /> DM</span>}
              <small>{rule.replies_sent} replied · {rule.dms_sent} DMs sent</small>
            </div>
          </div>
          <div className="ig-rule-actions"><button className="bd-button secondary compact" onClick={() => onEdit(rule)}>Edit</button><button className="bd-icon-button subtle-danger" aria-label={`Delete ${rule.name}`} onClick={() => { void remove(rule); }}><Trash2 size={15} /></button></div>
        </article>;
      })}</div>}
  </section>;
}

function RuleEditor({ rule, initialReel, reels, link, onClose, onSaved }: { rule?: Rule; initialReel?: string; reels: Reel[]; link: string; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(rule?.name ?? "");
  const [reelPk, setReelPk] = useState(rule?.reel_pk ?? initialReel ?? "*");
  const [keywords, setKeywords] = useState<string[]>(rule?.keywords ?? []);
  const [keywordDraft, setKeywordDraft] = useState("");
  const [mode, setMode] = useState<"contains" | "exact">(rule?.match_mode ?? "contains");
  const [replyOn, setReplyOn] = useState(rule?.reply_enabled ?? true);
  const [replies, setReplies] = useState((rule?.reply_templates ?? ["Hi @{username}! Just sent you the details in DM 💌"]).join("\n"));
  const [dmOn, setDmOn] = useState(rule?.dm_enabled ?? false);
  const [dm, setDm] = useState(rule?.dm_template ?? "Hi {name}! Thanks for your interest 🙌 Here is the link to order: {link}");
  const [onlyNew, setOnlyNew] = useState(rule?.only_new ?? true);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const replyBox = useRef<HTMLTextAreaElement>(null);
  const dmBox = useRef<HTMLTextAreaElement>(null);

  const addKeyword = (raw: string) => {
    const parts = raw.split(",").map((k) => k.trim()).filter(Boolean);
    if (parts.length) setKeywords((current) => [...new Set([...current, ...parts])]);
    setKeywordDraft("");
  };
  const insert = (box: RefObject<HTMLTextAreaElement | null>, set: (v: string) => void, value: string, token: string) => {
    const el = box.current; const start = el?.selectionStart ?? value.length; const end = el?.selectionEnd ?? value.length;
    set(value.slice(0, start) + token + value.slice(end));
    window.setTimeout(() => { el?.focus(); el?.setSelectionRange(start + token.length, start + token.length); }, 0);
  };
  const replyLines = replies.split("\n").map((r) => r.trim()).filter(Boolean);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true); setError("");
    const draft = keywordDraft.trim() ? [...new Set([...keywords, ...keywordDraft.split(",").map((k) => k.trim()).filter(Boolean)])] : keywords;
    try {
      await bot(rule ? `/rules/${rule.id}` : "/rules", { method: rule ? "PUT" : "POST", body: JSON.stringify({ name, reel_pk: reelPk, keywords: draft, match_mode: mode, reply_enabled: replyOn, reply_templates: replyLines, dm_enabled: dmOn, dm_template: dm, only_new: onlyNew, enabled: rule?.enabled ?? true }) });
      onSaved();
    } catch (e) { setError(e instanceof Error ? e.message : "Could not save"); } finally { setSaving(false); }
  };

  return <div className="bd-modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
    <section className="bd-product-modal ig-editor">
      <header><div><span className="bd-overline">INSTAGRAM RULE</span><h2>{rule ? "Edit rule" : "New rule"}</h2></div><button className="bd-icon-button" onClick={onClose} aria-label="Close"><X size={17} /></button></header>
      <form onSubmit={(event) => { void save(event); }}>
        <div className="bd-form-grid">
          <label>Rule name<input required value={name} maxLength={80} placeholder="e.g. Watch: price questions" onChange={(e) => setName(e.target.value)} /></label>
          <label>Which reel or post?<select value={reelPk} onChange={(e) => setReelPk(e.target.value)}><option value="*">All my recent reels (not posts)</option>{reels.map((r) => <option key={r.pk} value={r.pk}>{kindLabel(r)} · {(r.caption || "No caption").slice(0, 34)}{hasViews(r) ? ` · ${compact(r.views)} views` : ""}</option>)}{reelPk !== "*" && !reels.some((r) => r.pk === reelPk) && <option value={reelPk}>Item {reelPk}</option>}</select></label>
        </div>

        <fieldset className="ig-fieldset">
          <legend>When someone comments…</legend>
          <div className="ig-chips">{keywords.map((k) => <span key={k}>{k}<button type="button" aria-label={`Remove ${k}`} onClick={() => setKeywords(keywords.filter((x) => x !== k))}><X size={11} /></button></span>)}
            <input value={keywordDraft} placeholder={keywords.length ? "Add another…" : "Type a keyword and press Enter, e.g. price"} onChange={(e) => setKeywordDraft(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === ",") { e.preventDefault(); addKeyword(keywordDraft); } }} onBlur={() => addKeyword(keywordDraft)} /></div>
          <div className="ig-seg" role="radiogroup" aria-label="Match mode"><button type="button" role="radio" aria-checked={mode === "contains"} className={mode === "contains" ? "on" : ""} onClick={() => setMode("contains")}>Comment contains the word</button><button type="button" role="radio" aria-checked={mode === "exact"} className={mode === "exact" ? "on" : ""} onClick={() => setMode("exact")}>Comment is exactly the word</button></div>
          <small>{keywords.length ? "Any one keyword is enough." : "No keywords: the rule answers every comment on the reel."}</small>
        </fieldset>

        <fieldset className="ig-fieldset">
          <legend>Reply on the reel</legend>
          <label className="bd-switch-row"><input type="checkbox" checked={replyOn} onChange={(e) => setReplyOn(e.target.checked)} /><span className="bd-switch" aria-hidden="true" /><span><strong>Reply to the comment</strong><small>Write one reply per line. The bot picks a different one each time, so it never looks copy-pasted.</small></span></label>
          {replyOn && <><div className="ig-tokens">{["{username}", "{name}", "{link}"].map((t) => <button type="button" key={t} onClick={() => insert(replyBox, setReplies, replies, t)}>{t}</button>)}</div>
            <textarea ref={replyBox} rows={4} value={replies} onChange={(e) => setReplies(e.target.value)} /></>}
        </fieldset>

        <fieldset className="ig-fieldset">
          <legend>Send a DM</legend>
          <label className="bd-switch-row"><input type="checkbox" checked={dmOn} onChange={(e) => setDmOn(e.target.checked)} /><span className="bd-switch" aria-hidden="true" /><span><strong>Send a private message to the commenter</strong><small>This reel's own DM message. Use {"{link}"} for your store link (set it in Safety & log).</small></span></label>
          {dmOn && <><div className="ig-tokens">{["{username}", "{name}", "{link}"].map((t) => <button type="button" key={t} onClick={() => insert(dmBox, setDm, dm, t)}>{t}</button>)}</div>
            <textarea ref={dmBox} rows={4} value={dm} onChange={(e) => setDm(e.target.value)} /></>}
        </fieldset>

        <label className="bd-switch-row"><input type="checkbox" checked={onlyNew} onChange={(e) => setOnlyNew(e.target.checked)} /><span className="bd-switch" aria-hidden="true" /><span><strong>Only answer new comments</strong><small>Ignores comments written before this rule existed, so old comments don't get a flood of replies.</small></span></label>

        <div className="ig-preview" aria-label="Preview">
          <span className="bd-overline">PREVIEW</span>
          <div className="ig-bubble them"><b>priya_s</b>{keywords[0] ? `${keywords[0]}?` : "Love this! Where can I get it?"}</div>
          {replyOn && replyLines[0] && <div className="ig-bubble me"><b>You</b>{render(replyLines[0], link)}</div>}
          {dmOn && dm.trim() && <div className="ig-bubble dm"><b>DM to @priya_s</b>{render(dm, link)}</div>}
        </div>

        {error && <p className="bd-error">{error}</p>}
        <footer><button type="button" className="bd-button secondary" onClick={onClose}>Cancel</button><button className="bd-button primary" disabled={saving}>{saving ? "Saving…" : "Save rule"} <Check size={15} /></button></footer>
      </form>
    </section>
  </div>;
}

/* ---------- scheduler ---------- */
const pad = (n: number) => String(n).padStart(2, "0");
const localInput = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;

function ScheduleView() {
  const posts = useBot<{ items: Post[] }>("/posts", 15_000);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState("");
  const [caption, setCaption] = useState("");
  const [at, setAt] = useState(() => localInput(new Date(Date.now() + 3600_000)));
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const [drag, setDrag] = useState(false);

  useEffect(() => { if (!file) { setPreview(""); return; } const url = URL.createObjectURL(file); setPreview(url); return () => URL.revokeObjectURL(url); }, [file]);
  const preset = (hours: number, hour?: number) => { const d = new Date(); if (hour !== undefined) { d.setDate(d.getDate() + hours); d.setHours(hour, 0, 0, 0); } else d.setTime(d.getTime() + hours * 3600_000); setAt(localInput(d)); };

  const upload = (now: boolean) => {
    if (!file) { setError("Choose a video first"); return; }
    setError(""); setDone(""); setProgress(0);
    const form = new FormData();
    form.append("video", file); form.append("caption", caption);
    form.append("scheduled_at", now ? "now" : new Date(at).toISOString());
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/admin/instagram/posts");
    xhr.upload.onprogress = (event) => { if (event.lengthComputable) setProgress(Math.round((event.loaded / event.total) * 100)); };
    xhr.onload = () => {
      setProgress(null);
      let message = "";
      try { message = (JSON.parse(xhr.responseText) as { error?: string }).error ?? ""; } catch { /* ignore */ }
      if (xhr.status >= 200 && xhr.status < 300) { setDone(now ? "Reel is being published. It appears on Instagram within a minute or two." : "Reel scheduled."); setFile(null); setCaption(""); void posts.reload(); } else setError(message || `Upload failed (${xhr.status})`);
    };
    xhr.onerror = () => { setProgress(null); setError("Upload failed. Check your connection."); };
    xhr.send(form);
  };
  const retry = async (id: number) => { await bot(`/posts/${id}/retry`, { method: "POST" }); void posts.reload(); };
  const remove = async (post: Post) => { if (window.confirm(post.status === "scheduled" ? "Cancel this scheduled reel?" : "Remove this from the list?")) { try { await bot(`/posts/${post.id}`, { method: "DELETE" }); } catch (e) { window.alert(e instanceof Error ? e.message : "Failed"); } void posts.reload(); } };

  return <section className="ig-schedule">
    <div className="ig-compose">
      <div className="ig-section-head"><div><h3>Post a reel</h3><p>Upload a video, write the caption and choose when it goes live.</p></div></div>
      <label className={`ig-drop ${drag ? "drag" : ""} ${file ? "has" : ""}`} onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)} onDrop={(e) => { e.preventDefault(); setDrag(false); const f = e.dataTransfer.files[0]; if (f) setFile(f); }}>
        <input type="file" accept="video/mp4,video/quicktime,.mp4,.mov" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        {file ? <><video src={preview} muted playsInline controls /><span>{file.name} · {(file.size / 1048576).toFixed(1)} MB</span></> : <><Upload size={26} /><b>Drop your reel here or tap to choose</b><small>MP4 or MOV, vertical 9:16, up to about 90 MB</small></>}
      </label>
      <label className="ig-field">Caption <small>{caption.length} / 2200</small><textarea rows={5} maxLength={2200} value={caption} placeholder="Write a caption with hashtags… e.g. Comment WATCH and I'll DM you the link 👇" onChange={(e) => setCaption(e.target.value)} /></label>
      <div className="ig-when">
        <label className="ig-field">Publish at<input type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} /></label>
        <div className="ig-presets"><button type="button" onClick={() => preset(1)}>In 1 hour</button><button type="button" onClick={() => preset(0, 20)}>Today 8 PM</button><button type="button" onClick={() => preset(1, 9)}>Tomorrow 9 AM</button></div>
      </div>
      {progress !== null && <div className="ig-progress" role="progressbar" aria-valuenow={progress}><i style={{ width: `${progress}%` }} /><span>Uploading {progress}%</span></div>}
      {error && <p className="bd-error">{error}</p>}
      {done && <p className="ig-done"><Check size={15} /> {done}</p>}
      <div className="ig-compose-actions"><button className="bd-button secondary" disabled={progress !== null} onClick={() => upload(true)}>Post now</button><button className="bd-button primary" disabled={progress !== null} onClick={() => upload(false)}><CalendarDays size={15} /> Schedule reel</button></div>
    </div>

    <div className="ig-queue">
      <div className="ig-section-head"><div><h3>Queue</h3><p>Reels waiting, published, or failed.</p></div></div>
      {posts.loading ? <div className="bd-state">Loading…</div> : posts.error ? <div className="bd-state error">{posts.error}</div> : !(posts.data?.items.length) ? <div className="ig-empty small"><Clock3 size={22} /><p>Nothing scheduled yet.</p></div> :
        <div className="ig-posts">{posts.data.items.map((post) => <article key={post.id} className={`ig-post ${post.status}`}>
          <span className="ig-post-icon"><Film size={18} /></span>
          <div><b>{post.caption ? post.caption.slice(0, 70) : post.original_name}</b><small>{post.status === "posted" ? "Published" : "Goes live"} {when(post.scheduled_at)}</small>{post.error && <em>{post.error}</em>}</div>
          <span className={`ig-status ${post.status}`}>{post.status}</span>
          <div className="ig-post-actions">{post.result_url && <a className="bd-button secondary compact" href={post.result_url} target="_blank" rel="noreferrer">Open</a>}{post.status === "failed" && <button className="bd-button secondary compact" onClick={() => { void retry(post.id); }}>Retry</button>}{post.status !== "posting" && <button className="bd-icon-button subtle-danger" aria-label="Remove" onClick={() => { void remove(post); }}><Trash2 size={15} /></button>}</div>
        </article>)}</div>}
    </div>
  </section>;
}

/* ---------- analyzer ---------- */
function AnalyzerView({ reels, initial, onRule }: { reels: Reel[]; initial?: string; onRule: (pk: string) => void }) {
  const [pk, setPk] = useState(initial ?? "");
  const [data, setData] = useState<Analysis>();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  useEffect(() => { if (!pk && reels[0]) setPk(reels[0].pk); }, [reels, pk]);
  useEffect(() => {
    if (!pk) return;
    let live = true;
    setLoading(true); setError("");
    bot<Analysis>(`/reels/${pk}/analysis`).then((result) => { if (live) setData(result); }).catch((e: unknown) => { if (live) { setData(undefined); setError(e instanceof Error ? e.message : "Failed"); } }).finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [pk]);
  const maxHour = Math.max(1, ...(data?.comments_by_hour ?? [1]));
  const tile = (label: string, value: string, sub?: string) => <div className="ig-tile"><span>{label}</span><b>{value}</b>{sub && <small>{sub}</small>}</div>;
  return <section>
    <div className="ig-section-head"><div><h3>Analyzer</h3><p>Pick a reel or post to see how it performs and what people are asking.</p></div></div>
    <div className="ig-picker">{reels.map((r) => <button key={r.pk} className={r.pk === pk ? "on" : ""} onClick={() => setPk(r.pk)} aria-label={r.caption || r.code} title={kindLabel(r)}><Thumb src={r.thumbnail} /></button>)}</div>
    {loading ? <div className="bd-state">Analyzing…</div> : error ? <div className="bd-state error">{error}</div> : data && <>
      <div className="ig-analysis-head"><Thumb src={data.reel.thumbnail} className="sm" /><div><b>{data.reel.caption || "No caption"}</b><small>{when(data.reel.taken_at)} · <a href={data.reel.url} target="_blank" rel="noreferrer">Open on Instagram</a></small></div><button className="bd-button primary compact" onClick={() => onRule(data.reel.pk)}><Zap size={13} /> Automate this</button></div>
      <div className="ig-tiles">
        {tile("Views", hasViews(data.reel) ? compact(data.reel.views) : "n/a", hasViews(data.reel) ? undefined : "not shown for photos")}{tile("Likes", compact(data.reel.likes), data.like_rate !== null ? `${data.like_rate}% of views` : undefined)}{tile("Comments", compact(data.reel.comments), data.comment_rate !== null ? `${data.comment_rate}% of views` : undefined)}
        {tile("Engagement", data.engagement_rate !== null ? `${data.engagement_rate}%` : "n/a", "likes + comments ÷ views")}{tile("Buying signals", String(data.buying_intent), `of ${data.sampled_comments} comments`)}{tile("Questions", String(data.questions), `${data.unique_commenters} people commenting`)}
      </div>
      <ul className="ig-hints">{data.hints.map((h) => <li key={h}><Zap size={14} />{h}</li>)}</ul>
      <div className="ig-cols">
        <div className="bd-panel ig-card"><h4>When people comment</h4><div className="ig-hours" role="img" aria-label="Comments by hour of day">{data.comments_by_hour.map((n, h) => <div key={h} title={`${h}:00 · ${n} comments`}><i style={{ height: `${(n / maxHour) * 100}%` }} /><small>{h % 6 === 0 ? h : ""}</small></div>)}</div></div>
        <div className="bd-panel ig-card"><h4>Words viewers use</h4><div className="ig-words">{data.top_words.length ? data.top_words.map((w) => <span key={w.word} style={{ fontSize: `${12 + Math.min(8, w.count)}px` }}>{w.word}<small>{w.count}</small></span>) : <em>Not enough comments yet.</em>}</div></div>
      </div>
      <div className="bd-panel ig-card"><h4>Top comments</h4>{data.top_comments.length ? <ul className="ig-top">{data.top_comments.map((c, i) => <li key={i}><b>@{c.username}</b><span>{c.text}</span><small><Heart size={11} /> {c.likes}</small></li>)}</ul> : <em>No comments yet.</em>}</div>
      <p className="ig-foot">Automation on this reel: {data.automation.replies_sent} replies and {data.automation.dms_sent} DMs sent.</p>
    </>}
  </section>;
}

/* ---------- safety & log ---------- */
function SafetyView({ status, reload }: { status: Status; reload: () => void }) {
  const [form, setForm] = useState<Record<string, string>>(status.settings);
  const [saved, setSaved] = useState("");
  const [error, setError] = useState("");
  const [kind, setKind] = useState("");
  const log = useBot<{ items: Activity[] }>(`/activity?limit=80${kind ? `&kind=${kind}` : ""}`, 15_000);
  const set = (key: string, value: string) => setForm((c) => ({ ...c, [key]: value }));
  const save = async (event: FormEvent) => {
    event.preventDefault(); setError(""); setSaved("");
    try { await bot("/settings", { method: "PUT", body: JSON.stringify(form) }); setSaved("Saved"); reload(); } catch (e) { setError(e instanceof Error ? e.message : "Failed"); }
  };
  const num = (key: string, label: string, hint: string, min = 0, max = 999) => <label>{label}<input type="number" min={min} max={max} value={form[key] ?? ""} onChange={(e) => set(key, e.target.value)} /><small>{hint}</small></label>;
  return <section className="ig-safety">
    <form className="bd-panel ig-card" onSubmit={(event) => { void save(event); }}>
      <h4>Safety limits</h4>
      <p className="ig-note">Instagram can restrict accounts that act like a bot. Keep limits low, especially on a new account, and let the bot wait between actions.</p>
      <div className="ig-form">
        {num("daily_comment_limit", "Replies per day", "Start with 30 to 60", 0, 500)}{num("daily_dm_limit", "DMs per day", "Start with 20 to 40", 0, 300)}
        {num("min_delay", "Shortest wait (seconds)", "Between two actions", 5, 600)}{num("max_delay", "Longest wait (seconds)", "A random time in between", 5, 1200)}
        {num("poll_minutes", "Check comments every (minutes)", "3 to 5 is plenty", 1, 60)}
        <label>Time zone<select value={form.tz_offset_minutes ?? "330"} onChange={(e) => set("tz_offset_minutes", e.target.value)}>{[["330", "India (IST)"], ["-300", "US Eastern"], ["-360", "US Central"], ["-420", "US Mountain"], ["-480", "US Pacific"], ["0", "UTC"], ["240", "Dubai"]].map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select><small>Used for "per day" and active hours</small></label>
        {num("active_from", "Active from (hour)", "0 to 23", 0, 23)}{num("active_to", "Active until (hour)", "1 to 24. 0 to 24 = all day", 1, 24)}
        <label className="wide">Store link used as {"{link}"}<input type="url" placeholder="https://your-store.com" value={form.store_link ?? ""} onChange={(e) => set("store_link", e.target.value)} /><small>Inserted into replies and DMs wherever you write {"{link}"}</small></label>
      </div>
      {error && <p className="bd-error">{error}</p>}
      <div className="ig-compose-actions"><span className="ig-done">{saved}</span><button className="bd-button primary">Save limits <Check size={15} /></button></div>
    </form>

    <div className="bd-panel ig-card">
      <div className="ig-log-head"><h4>Activity log</h4><div className="ig-seg small">{[["", "All"], ["comment", "Replies"], ["dm", "DMs"], ["post", "Posts"], ["system", "System"]].map(([v, l]) => <button key={v} className={kind === v ? "on" : ""} onClick={() => setKind(v)}>{l}</button>)}</div></div>
      {log.loading ? <div className="bd-state">Loading…</div> : !log.data?.items.length ? <div className="ig-empty small"><p>Nothing yet. Actions appear here as the bot works.</p></div> :
        <ul className="ig-log">{log.data.items.map((a) => <li key={a.id} className={a.status}><span className={`ig-kind ${a.kind}`}>{a.kind === "comment" ? "Reply" : a.kind === "dm" ? "DM" : a.kind === "post" ? "Post" : "System"}</span><div><b>{a.username ? `@${a.username}` : a.status === "failed" ? "Failed" : "Info"}</b><span>{a.detail}</span></div><small>{ago(a.at)}</small></li>)}</ul>}
    </div>
  </section>;
}
