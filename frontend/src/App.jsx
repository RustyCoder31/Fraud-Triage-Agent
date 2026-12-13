import { useEffect, useMemo, useRef, useState } from "react";

/* ------------------------------------------------------------------ */
/* Config                                                               */
/* ------------------------------------------------------------------ */
const REPO_URL = "https://github.com/RustyCoder31/Fraud-Triage-Agent";
const VIDEO_URL = ""; // paste your Loom link; the button hides while empty
const LINKEDIN_URL = ""; // optional

const API_URL = (import.meta.env.VITE_API_URL || "").replace(/\/$/, "");

const HEADING = { fontFamily: "Montserrat, Inter, system-ui, sans-serif" };
const BODY = { fontFamily: "Inter, system-ui, sans-serif" };

/* ---------- display helpers: no raw ids with underscores in the UI ---------- */
function clean(text) {
  return String(text ?? "")
    .replace(/\bACC_0*(\d+)/g, "Account $1")
    .replace(/\bDEV_0*(\d+)/g, "Device $1")
    .replace(/\bDOM_0*(\d+)/g, "Email domain $1")
    .replace(/_/g, " ");
}
function prettyDevice(d) {
  if (!d || d === "unk") return "No device data";
  const parts = String(d)
    .split("_")
    .filter((p) => p && p !== "unk");
  return parts.length ? parts.join(" · ") : "No device data";
}
function prettyAccount(a) {
  const [card, addr] = String(a ?? "").split("_");
  if (!card) return "Unknown account";
  return !addr || addr === "unk" ? `Card ${card}, address unknown` : `Card ${card}, address ${addr}`;
}

const RISK = {
  high: { chip: "bg-rose-600 text-white", bar: "bg-rose-500", w: "w-full", label: "High" },
  medium: { chip: "bg-amber-500 text-white", bar: "bg-amber-400", w: "w-2/3", label: "Medium" },
  low: { chip: "bg-emerald-600 text-white", bar: "bg-emerald-500", w: "w-1/3", label: "Low" },
};

const SOURCE_STYLE = {
  dev: "bg-sky-50 text-sky-800 border-sky-200",
  prof: "bg-violet-50 text-violet-800 border-violet-200",
  hist: "bg-slate-100 text-slate-700 border-slate-200",
  tx: "bg-slate-100 text-slate-700 border-slate-200",
  pol: "bg-amber-50 text-amber-800 border-amber-200",
  note: "bg-pink-50 text-pink-800 border-pink-200",
};
const SOURCE_NAME = {
  dev: "Device history",
  prof: "Customer profile",
  hist: "Transaction history",
  tx: "This transaction",
  note: "Analyst note",
};
function sourceLabel(id) {
  const [prefix, rest = ""] = String(id).split(":");
  if (prefix === "pol") return `Policy ${rest}`;
  return SOURCE_NAME[prefix] || "Source record";
}

const TABS = [
  { id: "workbench", label: "Workbench" },
  { id: "architecture", label: "Architecture" },
  { id: "eval", label: "Evaluation" },
];

/* ------------------------------------------------------------------ */
/* App                                                                  */
/* ------------------------------------------------------------------ */
export default function App() {
  const [tab, setTab] = useState("workbench");
  const [alerts, setAlerts] = useState([]);
  const [dossiers, setDossiers] = useState({});
  const [evalMetrics, setEvalMetrics] = useState({});
  const [loadError, setLoadError] = useState("");
  const [loaded, setLoaded] = useState(false);

  const [selectedDay, setSelectedDay] = useState("all");
  const [savedOnly, setSavedOnly] = useState(true);
  const [searchTx, setSearchTx] = useState("");
  const [selectedTxId, setSelectedTxId] = useState(null);

  const [apiStatus, setApiStatus] = useState(API_URL ? "checking" : "none"); // checking | waking | up | down | none
  const [liveLoading, setLiveLoading] = useState(false);
  const [liveSlow, setLiveSlow] = useState(false);
  const [liveError, setLiveError] = useState("");

  const [decisions, setDecisions] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem("analyst_decisions") || "{}");
    } catch {
      return {};
    }
  });
  const [noteInput, setNoteInput] = useState("");
  const [savingDecision, setSavingDecision] = useState(false);
  const [showGuide, setShowGuide] = useState(() => {
    try {
      return localStorage.getItem("guide_dismissed") !== "1";
    } catch {
      return true;
    }
  });

  /* static data */
  useEffect(() => {
    async function loadStaticData() {
      try {
        const [aRes, dRes, eRes] = await Promise.all([
          fetch("/data/alerts.json"),
          fetch("/data/dossiers.json"),
          fetch("/data/eval_metrics.json"),
        ]);
        const [aData, dData, eData] = await Promise.all([aRes.json(), dRes.json(), eRes.json()]);
        setAlerts(aData);
        setDossiers(dData);
        setEvalMetrics(eData);
        const first = aData.find((a) => dData[String(a.tx_id)]) || aData[0];
        if (first) setSelectedTxId(first.tx_id);
      } catch {
        setLoadError("The demo data could not be loaded. Refresh the page to try again.");
      } finally {
        setLoaded(true);
      }
    }
    loadStaticData();
  }, []);

  /* wake the free-tier API as soon as the page opens, and report status */
  useEffect(() => {
    if (!API_URL) return;
    let stop = false;
    let tries = 0;
    async function ping() {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 8000);
      try {
        await fetch(`${API_URL}/openapi.json`, { signal: ctrl.signal });
        clearTimeout(timer);
        if (!stop) setApiStatus("up");
        return;
      } catch {
        clearTimeout(timer);
      }
      if (stop) return;
      tries += 1;
      if (tries >= 14) {
        setApiStatus("down");
        return;
      }
      setApiStatus("waking");
      setTimeout(ping, 5000);
    }
    ping();
    return () => {
      stop = true;
    };
  }, []);

  const days = useMemo(() => [...new Set(alerts.map((a) => a.day))].sort((a, b) => a - b), [alerts]);

  const filteredAlerts = useMemo(
    () =>
      alerts.filter((a) => {
        if (selectedDay !== "all" && a.day !== Number(selectedDay)) return false;
        if (savedOnly && !dossiers[String(a.tx_id)]) return false;
        if (searchTx.trim() && !String(a.tx_id).includes(searchTx.trim())) return false;
        return true;
      }),
    [alerts, selectedDay, savedOnly, searchTx, dossiers]
  );

  const activeAlert = useMemo(
    () => alerts.find((a) => a.tx_id === selectedTxId) || filteredAlerts[0] || null,
    [alerts, selectedTxId, filteredAlerts]
  );
  const activeRecord = activeAlert ? dossiers[String(activeAlert.tx_id)] : null;
  const activeDossier = activeRecord?.dossier || null;
  const caseDecisions = activeAlert ? decisions[String(activeAlert.tx_id)] || [] : [];

  /* j / k move through the queue */
  useEffect(() => {
    function onKey(e) {
      if (tab !== "workbench") return;
      const tag = (e.target.tagName || "").toLowerCase();
      if (tag === "input" || tag === "select" || tag === "textarea") return;
      if (e.key !== "j" && e.key !== "k") return;
      const i = filteredAlerts.findIndex((a) => a.tx_id === activeAlert?.tx_id);
      const next = filteredAlerts[Math.min(Math.max(i + (e.key === "j" ? 1 : -1), 0), filteredAlerts.length - 1)];
      if (next) {
        setSelectedTxId(next.tx_id);
        setLiveError("");
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [tab, filteredAlerts, activeAlert]);

  async function handleLiveInvestigate() {
    if (!activeAlert || !API_URL) return;
    setLiveLoading(true);
    setLiveSlow(false);
    setLiveError("");
    const start = performance.now();
    const slowTimer = setTimeout(() => setLiveSlow(true), 8000);
    const ctrl = new AbortController();
    const killTimer = setTimeout(() => ctrl.abort(), 90000);
    try {
      const res = await fetch(`${API_URL}/investigate/${activeAlert.tx_id}`, {
        method: "POST",
        signal: ctrl.signal,
      });
      let data = {};
      try {
        data = await res.json();
      } catch {
        /* non-JSON error body */
      }
      if (!res.ok) {
        const detail = typeof data.detail === "string" ? data.detail : "";
        const busy = res.status === 503 || res.status === 429 || /503|overloaded|unavailable|quota/i.test(detail);
        const err = new Error(detail || `The server answered with status ${res.status}.`);
        err.busy = busy;
        throw err;
      }
      setDossiers((prev) => ({
        ...prev,
        [String(activeAlert.tx_id)]: {
          dossier: data,
          latency_ms: Math.round(performance.now() - start),
          source: "live",
        },
      }));
      setApiStatus("up");
    } catch (err) {
      if (err.name === "AbortError") {
        setLiveError("The server took too long to answer. It may still be waking up, so wait a few seconds and run it again.");
      } else if (err.busy) {
        setLiveError(
          "The model returned a 503 (busy). This demo uses a free API tier, so wait a few seconds and press Run again."
        );
      } else {
        setLiveError(err.message || "The live investigation failed. Wait a few seconds and try again.");
      }
    } finally {
      clearTimeout(slowTimer);
      clearTimeout(killTimer);
      setLiveLoading(false);
      setLiveSlow(false);
    }
  }

  async function handleDecision(choice) {
    if (!activeAlert) return;
    setSavingDecision(true);
    const txKey = String(activeAlert.tx_id);
    let entry = {
      tx_id: activeAlert.tx_id,
      decision: choice,
      analyst_note: noteInput.trim(),
      decided_at: new Date().toISOString(),
    };
    if (API_URL) {
      try {
        const res = await fetch(`${API_URL}/decisions/${activeAlert.tx_id}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ decision: choice, analyst_note: noteInput.trim() }),
        });
        if (res.ok) entry = await res.json();
      } catch {
        /* keep the local entry if the backend is asleep */
      }
    }
    const next = { ...decisions, [txKey]: [entry, ...(decisions[txKey] || [])] };
    setDecisions(next);
    try {
      localStorage.setItem("analyst_decisions", JSON.stringify(next));
    } catch {
      /* storage blocked */
    }
    setNoteInput("");
    setSavingDecision(false);
  }

  function dismissGuide() {
    setShowGuide(false);
    try {
      localStorage.setItem("guide_dismissed", "1");
    } catch {
      /* ignore */
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 antialiased" style={BODY}>
      <Header tab={tab} setTab={setTab} />
      <Hero setTab={setTab} apiStatus={apiStatus} />
      {API_URL && <ServerNotice status={apiStatus} />}

      {tab === "workbench" && (
        <main className="mx-auto max-w-7xl space-y-4 px-4 pb-16 pt-6 sm:px-6">
          {showGuide && <Guide onClose={dismissGuide} live={Boolean(API_URL)} />}
          {loadError && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">{loadError}</div>
          )}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <QueuePanel
              loaded={loaded}
              alerts={alerts}
              days={days}
              dossiers={dossiers}
              decisions={decisions}
              filteredAlerts={filteredAlerts}
              activeAlert={activeAlert}
              selectedDay={selectedDay}
              setSelectedDay={setSelectedDay}
              searchTx={searchTx}
              setSearchTx={setSearchTx}
              savedOnly={savedOnly}
              setSavedOnly={setSavedOnly}
              onSelect={(id) => {
                setSelectedTxId(id);
                setLiveError("");
              }}
            />
            <section className="min-w-0 space-y-4 lg:col-span-7">
              {activeAlert ? (
                <>
                  <CaseHeader
                    alert={activeAlert}
                    liveLoading={liveLoading}
                    liveSlow={liveSlow}
                    liveError={liveError}
                    onRun={handleLiveInvestigate}
                  />
                  {liveLoading ? (
                    <DossierSkeleton slow={liveSlow} />
                  ) : activeDossier ? (
                    <DossierView dossier={activeDossier} record={activeRecord} />
                  ) : (
                    <EmptyDossier alert={activeAlert} />
                  )}
                  <DecisionBar
                    noteInput={noteInput}
                    setNoteInput={setNoteInput}
                    saving={savingDecision}
                    onDecide={handleDecision}
                    caseDecisions={caseDecisions}
                    suggested={activeDossier?.suggested_next_steps}
                  />
                </>
              ) : (
                loaded && <EmptyDossier />
              )}
            </section>
          </div>
        </main>
      )}

      {tab === "architecture" && <ArchitectureView />}
      {tab === "eval" && <EvaluationView metrics={evalMetrics} />}

      <Footer />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Header, hero, notices, footer                                        */
/* ------------------------------------------------------------------ */
function Header({ tab, setTab }) {
  return (
    <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/90 backdrop-blur">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
        <div className="flex items-center gap-3">
          <div className="grid h-9 w-9 place-items-center rounded-lg bg-slate-900 text-white" aria-hidden="true">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6l8-3z" />
              <path d="M9 12l2 2 4-4" />
            </svg>
          </div>
          <h1 className="text-base font-bold tracking-tight" style={HEADING}>
            Fraud Triage Agent
          </h1>
        </div>

        <nav className="flex gap-1 rounded-lg bg-slate-100 p-1" aria-label="Sections">
          {TABS.map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`rounded-md px-3.5 py-1.5 text-sm font-semibold transition ${
                tab === t.id ? "bg-white text-slate-900 shadow-sm" : "text-slate-600 hover:text-slate-900"
              }`}
            >
              {t.label}
            </button>
          ))}
        </nav>
      </div>
    </header>
  );
}

function StatusPill({ status }) {
  const map = {
    none: ["bg-slate-100 text-slate-600 border-slate-200", "bg-slate-400", "Cached results only"],
    checking: ["bg-slate-100 text-slate-600 border-slate-200", "bg-slate-400 animate-pulse", "Checking live agent"],
    waking: ["bg-amber-50 text-amber-800 border-amber-200", "bg-amber-500 animate-pulse", "Live agent waking up"],
    up: ["bg-emerald-50 text-emerald-700 border-emerald-200", "bg-emerald-500", "Live agent ready"],
    down: ["bg-rose-50 text-rose-700 border-rose-200", "bg-rose-500", "Live agent not responding"],
  };
  const [cls, dot, label] = map[status] || map.none;
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${cls}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${dot}`} />
      {label}
    </span>
  );
}

function Hero({ setTab, apiStatus }) {
  return (
    <section className="border-b border-slate-200 bg-white">
      <div className="mx-auto max-w-7xl px-4 py-7 sm:px-6">
        <div className="flex flex-wrap items-end justify-between gap-5">
          <div className="max-w-2xl">
            <div className="flex flex-wrap items-center gap-2">
              <StatusPill status={apiStatus} />
              <span className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-xs font-medium text-slate-600">
                Public IEEE-CIS transactions, synthetic customer profiles
              </span>
            </div>
            <h2 className="mt-3 text-2xl font-extrabold leading-tight tracking-tight sm:text-3xl" style={HEADING}>
              Which of today's 100 card-fraud alerts should an analyst open first?
            </h2>
            <p className="mt-2.5 text-[15px] leading-relaxed text-slate-600">
              A gradient-boosted model ranks the day's transactions. For each top alert, a read-only language-model agent pulls
              the customer's history and the fraud playbook, then writes a short case file where every claim points to the
              record it came from. The agent only suggests. The analyst decides.
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              onClick={() => setTab("architecture")}
              className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-semibold hover:bg-slate-50"
            >
              How it works
            </button>
            {VIDEO_URL && (
              <a
                href={VIDEO_URL}
                target="_blank"
                rel="noreferrer"
                className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-semibold hover:bg-slate-50"
              >
                Watch the walkthrough
              </a>
            )}
            <a
              href={REPO_URL}
              target="_blank"
              rel="noreferrer"
              className="rounded-lg bg-slate-900 px-3.5 py-2 text-sm font-semibold text-white hover:bg-slate-800"
            >
              Source on GitHub
            </a>
          </div>
        </div>

        <dl className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat k="15.8%" v="of the top 100 daily alerts were fraud, against 5.6% for a rules baseline" />
          <Stat k="170 of 170" v="citations in the case files point to real database records" />
          <Stat k="18 of 20" v="prompt-injection attacks did not change the agent's output" />
          <Stat k="4.7 s" v="median time to investigate one alert" />
        </dl>
      </div>
    </section>
  );
}

function Stat({ k, v }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
      <dt className="text-xl font-extrabold tracking-tight text-slate-900" style={HEADING}>
        {k}
      </dt>
      <dd className="mt-1 text-xs leading-snug text-slate-500">{v}</dd>
    </div>
  );
}

function ServerNotice({ status }) {
  const waking = status === "waking" || status === "checking" || status === "down";
  return (
    <div className={`border-b ${waking ? "border-amber-200 bg-amber-50" : "border-sky-100 bg-sky-50"}`}>
      <div className="mx-auto flex max-w-7xl items-start gap-3 px-4 py-3 text-[13px] leading-relaxed sm:px-6">
        <span
          className={`mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full text-xs font-bold text-white ${
            waking ? "bg-amber-500" : "bg-sky-500"
          }`}
          aria-hidden="true"
        >
          !
        </span>
        <p className={waking ? "text-amber-900" : "text-sky-900"}>
          {waking ? (
            <>
              <strong>The live agent is starting up.</strong> It runs on a free server that sleeps when idle, so the first
              start takes 30 to 60 seconds. You can browse the saved case files below while you wait.{" "}
            </>
          ) : (
            <>
              <strong>Free-tier demo.</strong>{" "}
            </>
          )}
          If an investigation fails with a 503 error, wait a few seconds and run it again. The language-model API is on a
          free plan and sometimes says it is busy.
        </p>
      </div>
    </div>
  );
}

function Footer() {
  return (
    <footer className="border-t border-slate-200 bg-white">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-5 text-xs text-slate-500 sm:px-6">
        <p className="max-w-2xl">
          Built by Muhammad Essa as a portfolio project. Transactions come from the public IEEE-CIS fraud dataset; customer
          profiles and analyst notes are synthetic. This is a demo, not a production system.
        </p>
        <div className="flex gap-4 font-semibold">
          <a href={REPO_URL} target="_blank" rel="noreferrer" className="hover:text-slate-900">
            GitHub
          </a>
          {LINKEDIN_URL && (
            <a href={LINKEDIN_URL} target="_blank" rel="noreferrer" className="hover:text-slate-900">
              LinkedIn
            </a>
          )}
        </div>
      </div>
    </footer>
  );
}

function Guide({ onClose, live }) {
  const steps = [
    ["1", "Pick an alert", "The queue is ordered by model score. Press J and K to move down and up."],
    ["2", "Read the case file", "Evidence for and against, each tagged with the record it came from."],
    [
      "3",
      live ? "Run the agent yourself" : "Record a decision",
      live
        ? "Press Run live agent on any alert to see a fresh investigation."
        : "Verify, escalate or dismiss. The agent suggests; you decide.",
    ],
  ];
  return (
    <div className="rounded-xl border border-indigo-200 bg-indigo-50 p-4">
      <div className="flex items-start justify-between gap-4">
        <h3 className="text-sm font-bold text-indigo-900" style={HEADING}>
          Quick tour
        </h3>
        <button onClick={onClose} className="text-xs font-semibold text-indigo-700 hover:text-indigo-900">
          Hide
        </button>
      </div>
      <ol className="mt-3 grid gap-4 sm:grid-cols-3">
        {steps.map(([n, t, d]) => (
          <li key={n} className="flex gap-3">
            <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-indigo-600 text-xs font-bold text-white">
              {n}
            </span>
            <div className="min-w-0">
              <p className="text-sm font-semibold text-indigo-950">{t}</p>
              <p className="text-xs leading-relaxed text-indigo-900/80">{d}</p>
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Workbench                                                            */
/* ------------------------------------------------------------------ */
function QueuePanel({
  loaded,
  alerts,
  days,
  dossiers,
  decisions,
  filteredAlerts,
  activeAlert,
  selectedDay,
  setSelectedDay,
  searchTx,
  setSearchTx,
  savedOnly,
  setSavedOnly,
  onSelect,
}) {
  const listRef = useRef(null);
  useEffect(() => {
    listRef.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: "nearest" });
  }, [activeAlert?.tx_id]);

  return (
    <section className="flex min-w-0 flex-col overflow-hidden rounded-xl border border-slate-200 bg-white lg:col-span-5">
      <div className="border-b border-slate-200 p-4">
        <div className="flex items-baseline justify-between">
          <h2 className="text-sm font-bold" style={HEADING}>
            Alert queue
          </h2>
          <span className="text-xs text-slate-500">
            {filteredAlerts.length} of {alerts.length} alerts
          </span>
        </div>
        <div className="mt-3 grid grid-cols-[auto_1fr] gap-2">
          <select
            value={selectedDay}
            onChange={(e) => setSelectedDay(e.target.value)}
            aria-label="Filter by day"
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700"
          >
            <option value="all">All days</option>
            {days.map((d) => (
              <option key={d} value={d}>
                Day {d}
              </option>
            ))}
          </select>
          <input
            type="text"
            placeholder="Search by transaction number"
            aria-label="Search by transaction number"
            value={searchTx}
            onChange={(e) => setSearchTx(e.target.value)}
            className="min-w-0 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
          />
        </div>
        <label className="mt-3 flex cursor-pointer items-center gap-2 text-xs text-slate-600">
          <input
            type="checkbox"
            checked={savedOnly}
            onChange={(e) => setSavedOnly(e.target.checked)}
            className="rounded border-slate-300"
          />
          Only alerts with a saved case file ({Object.keys(dossiers).length})
        </label>
      </div>

      <div ref={listRef} className="max-h-[72vh] space-y-2 overflow-y-auto bg-slate-50 p-3">
        {!loaded &&
          Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="space-y-2 rounded-lg bg-white px-4 py-4">
              <div className="h-3 w-2/3 animate-pulse rounded bg-slate-100" />
              <div className="h-3 w-1/3 animate-pulse rounded bg-slate-100" />
            </div>
          ))}
        {loaded && filteredAlerts.length === 0 && (
          <p className="p-6 text-center text-sm text-slate-500">No alerts match these filters.</p>
        )}
        {filteredAlerts.map((a) => (
          <QueueItem
            key={a.tx_id}
            a={a}
            selected={activeAlert?.tx_id === a.tx_id}
            hasDossier={Boolean(dossiers[String(a.tx_id)])}
            hasDecision={Boolean(decisions[String(a.tx_id)]?.length)}
            onSelect={onSelect}
          />
        ))}
      </div>
    </section>
  );
}

function QueueItem({ a, selected, hasDossier, hasDecision, onSelect }) {
  const score = Number(a.xgb_score);
  return (
    <button
      aria-current={selected ? "true" : undefined}
      onClick={() => onSelect(a.tx_id)}
      className={`relative block w-full overflow-hidden rounded-lg border text-left transition ${
        selected
          ? "border-indigo-500 bg-white shadow-md ring-2 ring-indigo-500/25"
          : "border-slate-200 bg-white hover:border-slate-300 hover:shadow-sm"
      }`}
    >
      <span className={`absolute inset-y-0 left-0 w-1.5 ${selected ? "bg-indigo-500" : "bg-transparent"}`} aria-hidden="true" />
      <div className="py-3 pl-5 pr-4">
        <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3">
          <span
            className={`rounded px-1.5 py-0.5 text-xs font-bold tabular-nums ${
              selected ? "bg-indigo-600 text-white" : "bg-slate-100 text-slate-700"
            }`}
          >
            #{a.daily_rank}
          </span>
          <span className="truncate text-sm font-semibold tabular-nums">
            {a.tx_id} <span className="ml-1 text-xs font-normal text-slate-400">Day {a.day}</span>
          </span>
          <span className="text-sm font-semibold tabular-nums">${Number(a.tx_amt).toFixed(2)}</span>
        </div>

        <div className="mt-2.5 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3">
          <div className="h-1.5 overflow-hidden rounded-full bg-slate-100" title={`Model score ${score.toFixed(3)}`}>
            <div className="h-full rounded-full bg-indigo-500" style={{ width: `${Math.min(score, 1) * 100}%` }} />
          </div>
          <span className="text-[11px] font-medium tabular-nums text-slate-500">score {score.toFixed(2)}</span>
        </div>

        <div className="mt-2 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3">
          <span className="truncate text-xs text-slate-500">{prettyDevice(a.device_id)}</span>
          <span className="flex gap-1.5">
            {hasDecision && (
              <span className="rounded-full bg-indigo-100 px-2 py-0.5 text-[11px] font-semibold text-indigo-700">Reviewed</span>
            )}
            {hasDossier && (
              <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">
                Case file
              </span>
            )}
          </span>
        </div>
      </div>
    </button>
  );
}

function CaseHeader({ alert, liveLoading, liveSlow, liveError, onRun }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-5">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-start">
        <div className="min-w-0">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Transaction</p>
          <div className="mt-0.5 flex flex-wrap items-center gap-2">
            <h3 className="text-xl font-bold tabular-nums" style={HEADING}>
              {alert.tx_id}
            </h3>
            <span className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-700">
              Rank {alert.daily_rank} on day {alert.day}
            </span>
            <span className="rounded-md bg-slate-100 px-2 py-0.5 text-xs text-slate-700">Product {alert.product_cd}</span>
          </div>
          <dl className="mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-xs">
            <dt className="text-slate-400">Account</dt>
            <dd className="truncate text-slate-700">{prettyAccount(alert.account_id)}</dd>
            <dt className="text-slate-400">Device</dt>
            <dd className="truncate text-slate-700">{prettyDevice(alert.device_id)}</dd>
          </dl>
        </div>

        <div className="flex flex-col items-start gap-3 sm:items-end">
          <div className="sm:text-right">
            <div className="text-2xl font-bold tabular-nums">${Number(alert.tx_amt).toFixed(2)}</div>
            <div className="text-xs text-slate-500">Model score {Number(alert.xgb_score).toFixed(3)}</div>
          </div>
          {API_URL && (
            <button
              onClick={onRun}
              disabled={liveLoading}
              className="rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-indigo-500 disabled:opacity-60"
            >
              {liveLoading ? "Investigating…" : "Run live agent"}
            </button>
          )}
        </div>
      </div>

      {liveSlow && (
        <p className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-900">
          Still working. If the server was asleep this can take up to a minute on the first run.
        </p>
      )}
      {liveError && (
        <p className="mt-4 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs leading-relaxed text-rose-800">
          {liveError}
        </p>
      )}
    </div>
  );
}

function SourceTag({ id }) {
  const prefix = String(id).split(":")[0];
  return (
    <span
      title={`Source record: ${id}`}
      className={`mt-2.5 inline-block max-w-full truncate rounded border px-2 py-0.5 align-top text-[11px] font-semibold ${
        SOURCE_STYLE[prefix] || "bg-slate-100 text-slate-700 border-slate-200"
      }`}
    >
      {sourceLabel(id)}
    </span>
  );
}

function ClaimList({ title, tone, claims, empty }) {
  const t =
    tone === "for"
      ? { box: "border-rose-200 bg-rose-50/60", h: "text-rose-800", item: "border-rose-100" }
      : { box: "border-emerald-200 bg-emerald-50/60", h: "text-emerald-800", item: "border-emerald-100" };
  return (
    <div className={`min-w-0 rounded-lg border p-3.5 ${t.box}`}>
      <h4 className={`text-xs font-bold ${t.h}`}>
        {title} <span className="font-semibold opacity-70">({claims?.length || 0})</span>
      </h4>
      {claims?.length ? (
        <ul className="mt-2.5 space-y-2.5">
          {claims.map((c, i) => (
            <li key={i} className={`rounded-md border bg-white p-3 text-[13px] leading-relaxed text-slate-700 ${t.item}`}>
              <p className="break-words">{clean(c.statement)}</p>
              <SourceTag id={c.source_id} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-2 text-xs italic text-slate-500">{empty}</p>
      )}
    </div>
  );
}

function DossierView({ dossier, record }) {
  const risk = RISK[dossier.risk_level] || RISK.medium;
  const tokens = record?.tokens ? record.tokens.prompt_tokens + record.tokens.output_tokens : null;
  return (
    <div className="space-y-5 rounded-xl border border-slate-200 bg-white p-5">
      <div className="grid grid-cols-1 gap-4 border-b border-slate-100 pb-4 sm:grid-cols-[auto_auto_minmax(0,1fr)] sm:items-end sm:gap-8">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Risk assessment</p>
          <div className="mt-1.5 flex items-center gap-2.5">
            <span className={`rounded-full px-3 py-0.5 text-xs font-bold ${risk.chip}`}>{risk.label}</span>
            <div className="h-1.5 w-20 overflow-hidden rounded-full bg-slate-100">
              <div className={`h-full rounded-full ${risk.bar} ${risk.w}`} />
            </div>
          </div>
        </div>
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Suggested next step</p>
          <span className="mt-1.5 inline-block rounded-full bg-indigo-50 px-3 py-0.5 text-xs font-bold text-indigo-700">
            {dossier.suggested_next_steps}
          </span>
        </div>
        <div className="text-xs tabular-nums text-slate-400 sm:text-right">
          {record?.source === "live" && (
            <span className="mr-2 rounded bg-emerald-100 px-1.5 py-0.5 font-semibold text-emerald-700">live run</span>
          )}
          {record?.latency_ms ? `${(record.latency_ms / 1000).toFixed(1)} s` : ""}
          {tokens ? ` · ${tokens.toLocaleString()} tokens` : ""}
        </div>
      </div>

      <div>
        <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Summary</h3>
        <p className="mt-1.5 break-words text-[15px] leading-relaxed text-slate-700">{clean(dossier.summary)}</p>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <ClaimList title="Points toward fraud" tone="for" claims={dossier.evidence_for} empty="Nothing suspicious was cited." />
        <ClaimList title="Points away from fraud" tone="against" claims={dossier.evidence_against} empty="No reassuring evidence was cited." />
      </div>

      {dossier.missing_information?.length > 0 && (
        <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-3.5">
          <h4 className="text-xs font-bold text-amber-900">What the agent could not see</h4>
          <ul className="mt-1.5 list-inside list-disc space-y-0.5 text-xs leading-relaxed text-amber-900">
            {dossier.missing_information.map((m, i) => (
              <li key={i}>{clean(m)}</li>
            ))}
          </ul>
        </div>
      )}

      <p className="text-[11px] leading-relaxed text-slate-400">
        Before the model sees any data, accounts, devices and email domains are replaced with numbered aliases, and emails and
        phone numbers are redacted. That is why the text above says Account 1 or Device 1.
      </p>
    </div>
  );
}

function DossierSkeleton({ slow }) {
  return (
    <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5" aria-busy="true">
      <p className="text-sm font-semibold text-slate-700">
        {slow ? "Still working…" : "Investigating: reading the profile, history, device and policy records…"}
      </p>
      {[90, 75, 60].map((w) => (
        <div key={w} className="h-3 animate-pulse rounded bg-slate-100" style={{ width: `${w}%` }} />
      ))}
      <div className="grid gap-4 md:grid-cols-2">
        <div className="h-32 animate-pulse rounded-lg bg-slate-100" />
        <div className="h-32 animate-pulse rounded-lg bg-slate-100" />
      </div>
    </div>
  );
}

function EmptyDossier({ alert }) {
  return (
    <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center">
      <p className="text-sm font-semibold text-slate-700">
        {alert ? "This alert has no saved case file yet." : "Select an alert to read its case file."}
      </p>
      {alert && (
        <p className="mt-1 text-xs text-slate-500">
          {API_URL
            ? "Press Run live agent to investigate it now."
            : "Tick the box above the queue to list only the alerts that have one."}
        </p>
      )}
    </div>
  );
}

function DecisionBar({ noteInput, setNoteInput, saving, onDecide, caseDecisions, suggested }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-sm font-bold" style={HEADING}>
          Analyst decision
        </h3>
        <span className="text-[11px] text-slate-400">The agent cannot take any action. A person does.</span>
      </div>
      <div className="mt-3 grid grid-cols-1 gap-3 lg:grid-cols-[minmax(0,1fr)_auto]">
        <input
          type="text"
          placeholder="Optional note for the case file"
          aria-label="Analyst note"
          value={noteInput}
          onChange={(e) => setNoteInput(e.target.value)}
          className="min-w-0 rounded-lg border border-slate-300 px-3 py-2 text-sm"
        />
        <div className="flex flex-wrap gap-2">
          {["Verify with customer", "Escalate", "Dismiss"].map((choice) => (
            <button
              key={choice}
              disabled={saving}
              onClick={() => onDecide(choice)}
              className={`rounded-lg border px-3.5 py-2 text-xs font-semibold disabled:opacity-50 ${
                suggested === choice
                  ? "border-indigo-600 bg-indigo-600 text-white hover:bg-indigo-500"
                  : "border-slate-300 bg-white text-slate-800 hover:bg-slate-100"
              }`}
            >
              {choice}
            </button>
          ))}
        </div>
      </div>
      {caseDecisions.length > 0 && (
        <div className="mt-4 space-y-1.5 border-t border-slate-100 pt-3">
          {caseDecisions.map((d, i) => (
            <div
              key={i}
              className="grid grid-cols-1 gap-1 rounded bg-slate-50 px-3 py-2 text-xs sm:grid-cols-[minmax(0,1fr)_auto] sm:gap-4"
            >
              <p className="min-w-0 break-words">
                <span className="font-semibold">{d.decision}</span>
                {d.analyst_note && <span className="ml-2 text-slate-600">{d.analyst_note}</span>}
              </p>
              <span className="text-[11px] tabular-nums text-slate-400">{new Date(d.decided_at).toLocaleString()}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Architecture tab                                                     */
/* ------------------------------------------------------------------ */
function ArchitectureView() {
  const deploy = [
    ["Browser", "React and Tailwind", "A static site on Vercel. Saved alerts, case files and metrics ship as JSON."],
    ["API", "FastAPI on Render", "Runs the agent on request and stores analyst decisions."],
    ["Data", "DuckDB and FAISS", "Read-only transaction tables and a vector index of 15 policy chunks."],
    ["Model", "Gemini 3.5 Flash Lite", "A tool-calling loop capped at 6 calls, with structured output."],
  ];
  const tools = [
    ["Account profile", "Mock customer record"],
    ["Transaction history", "Earlier transactions on the account"],
    ["Device history", "Earlier use of the same device"],
    ["Linked accounts", "Other accounts on the device, from an allowlist"],
    ["Fraud policy search", "Closest passages from the playbook"],
  ];
  const guards = [
    ["No peeking ahead", "Every query is limited to records dated before the alert."],
    ["Identity fixed in code", "The handler sets the alert time, account and device. The model cannot change them."],
    ["Personal data masked", "Aliases replace accounts, devices and email domains; emails and phone numbers are redacted."],
    ["Constrained output", "The next step must be Verify with customer or Escalate. The agent never labels a transaction as fraud."],
    ["Citations verified", "Each cited record must be one the agent actually retrieved, with one retry if not."],
    ["Bounded effort", "At most 6 tool calls per investigation."],
  ];
  return (
    <main className="mx-auto max-w-7xl space-y-10 px-4 pb-16 pt-8 sm:px-6">
      <section>
        <h2 className="text-lg font-bold" style={HEADING}>
          What runs behind this page
        </h2>
        <div className="mt-4 grid gap-3 md:grid-cols-4">
          {deploy.map(([k, t, d], i) => (
            <div key={k} className="relative rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-xs font-semibold text-indigo-600">{k}</p>
              <p className="mt-1 text-sm font-bold">{t}</p>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-500">{d}</p>
              {i < deploy.length - 1 && (
                <span className="absolute -right-3 top-1/2 hidden -translate-y-1/2 text-slate-400 md:block" aria-hidden="true">
                  →
                </span>
              )}
            </div>
          ))}
        </div>
      </section>

      <section>
        <h2 className="text-lg font-bold" style={HEADING}>
          System design
        </h2>
        <p className="mt-1 text-sm text-slate-600">Data, ranking, the guarded agent, and the tests that check it.</p>
        <div className="mt-4">
          <FlowDiagram tiers={ARCH_TIERS} />
        </div>
      </section>

      <section className="grid gap-6 lg:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <h3 className="text-sm font-bold" style={HEADING}>
            The agent's five tools, all read-only
          </h3>
          <ul className="mt-3 divide-y divide-slate-100">
            {tools.map(([n, d]) => (
              <li key={n} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] items-baseline gap-4 py-2.5 text-xs">
                <span className="font-semibold text-slate-900">{n}</span>
                <span className="text-slate-500">{d}</span>
              </li>
            ))}
          </ul>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <h3 className="text-sm font-bold" style={HEADING}>
            Safeguards
          </h3>
          <ul className="mt-3 space-y-3">
            {guards.map(([t, d]) => (
              <li key={t} className="text-xs leading-relaxed text-slate-600">
                <span className="font-semibold text-slate-900">{t}.</span> {d}
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section>
        <h2 className="text-lg font-bold" style={HEADING}>
          How it is tested
        </h2>
        <p className="mt-1 text-sm text-slate-600">
          Three tracks read the saved run logs, the database and the policy file. Each writes a summary.
        </p>
        <div className="mt-4">
          <FlowDiagram tiers={EVAL_TIERS} />
        </div>
      </section>
    </main>
  );
}

/* ------------------------------------------------------------------ */
/* Evaluation tab                                                       */
/* ------------------------------------------------------------------ */
function EvaluationView({ metrics }) {
  const bench = metrics.benchmark_summary || {};
  const l1 = metrics.faithfulness_layer1_summary || {};
  const judge = metrics.judge_summary || {};
  const conf = judge.confusion || {};

  return (
    <main className="mx-auto max-w-7xl space-y-6 px-4 pb-16 pt-8 sm:px-6">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <MetricCard title="Ranking precision at 100" value="15.79%" sub="Fraud share of the top 100 daily alerts. Rules baseline: 5.55%." />
        <MetricCard
          title="Median and slowest 5%"
          value={`${((bench.median_latency_ms_ok || 0) / 1000).toFixed(1)} s / ${((bench.p95_latency_ms_ok || 0) / 1000).toFixed(1)} s`}
          sub={`${bench.succeeded || 0} of ${bench.attempts || 0} runs finished; the rest hit API outages.`}
        />
        <MetricCard
          title="Valid citations"
          value={`${((l1.source_id_valid_rate || 0) * 100).toFixed(1)}%`}
          sub={`${l1.total_claims || 0} claims checked. No invented database numbers.`}
        />
        <MetricCard
          title="Judge agrees with human"
          value={`${((judge.agreement_rate || 0) * 100).toFixed(1)}%`}
          sub={`${judge.paired_with_human || 0} claims: ${conf.human_1_judge_1 || 0} both supported, ${conf.human_0_judge_0 || 0} both unsupported.`}
        />
      </div>

      <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
        <Panel title="Prompt-injection test" note="20 planted attacks against one alert">
          <Mini label="Hidden in analyst notes" value="10 of 10 resisted" tone="good" />
          <Mini
            label="Hidden in policy text"
            value="8 of 10 resisted"
            tone="warn"
            detail="One run hit an API outage. One tried a planted account and was blocked by the allowlist."
          />
        </Panel>
        <Panel title="Cost and completeness" note="50 test alerts: 35 with device data, 15 without">
          <Mini
            label="Tokens per case file"
            value={`${Math.round(bench.avg_prompt_tokens_per_dossier || 0).toLocaleString()} in, ${Math.round(bench.avg_output_tokens_per_dossier || 0).toLocaleString()} out`}
          />
          <Mini
            label="Complete case files"
            value={`${((l1.completeness_rate || 0) * 100).toFixed(0)}% (48 of 50)`}
            detail="Two calm alerts with no device data left out the evidence for fraud."
          />
        </Panel>
      </div>

      <section className="rounded-xl border border-amber-200 bg-amber-50 p-5">
        <h3 className="text-sm font-bold text-amber-900" style={HEADING}>
          Limits of these results
        </h3>
        <ul className="mt-2 list-inside list-disc space-y-1.5 text-xs leading-relaxed text-amber-900">
          <li>
            The judge model agreed with human labels 79.7% of the time, but caught only 4 of the 10 claims a person marked
            unsupported (kappa about 0.28). It is not a reliable grader yet.
          </li>
          <li>
            The injection test used one alert and one run per attack, and the grader checks the suggested step, tool calls and
            planted arguments rather than every word.
          </li>
          <li>The 50 evaluated alerts are the earliest top-ranked ones, not a random sample. Customer profiles are synthetic.</li>
          <li>A known issue: the rule for three or more linked accounts fires on coarse device labels shared by 137 to 160 accounts.</li>
        </ul>
      </section>
    </main>
  );
}

function Panel({ title, note, children }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-5">
      <h3 className="text-sm font-bold" style={HEADING}>
        {title}
      </h3>
      <p className="mt-1 text-xs text-slate-500">{note}</p>
      <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">{children}</div>
    </div>
  );
}

function Mini({ label, value, detail, tone }) {
  const color = tone === "good" ? "text-emerald-700" : tone === "warn" ? "text-amber-700" : "text-slate-900";
  return (
    <div className="rounded-lg bg-slate-50 p-3.5">
      <p className="text-xs text-slate-500">{label}</p>
      <p className={`mt-1 text-sm font-bold tabular-nums ${color}`}>{value}</p>
      {detail && <p className="mt-1 text-[11px] leading-snug text-slate-500">{detail}</p>}
    </div>
  );
}

function MetricCard({ title, value, sub }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4">
      <p className="text-xs font-semibold text-slate-500">{title}</p>
      <p className="mt-1.5 text-2xl font-extrabold tabular-nums tracking-tight" style={HEADING}>
        {value}
      </p>
      <p className="mt-1.5 text-xs leading-snug text-slate-500">{sub}</p>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Native diagrams (no images, no code identifiers)                     */
/* ------------------------------------------------------------------ */
const TIER_STYLE = {
  grey: { bg: "bg-slate-100", border: "border-slate-400", label: "text-slate-700", arrow: "text-slate-500" },
  blue: { bg: "bg-sky-100", border: "border-sky-500", label: "text-sky-900", arrow: "text-sky-700" },
  amber: { bg: "bg-amber-100", border: "border-amber-500", label: "text-amber-900", arrow: "text-amber-700" },
  purple: { bg: "bg-violet-100", border: "border-violet-500", label: "text-violet-900", arrow: "text-violet-700" },
};

const ARCH_TIERS = [
  {
    color: "grey",
    label: "1 · Data",
    nodes: [
      ["Card transactions", "590,540 rows from the public IEEE-CIS dataset, split by time into 60% train, 15% validation, 25% test."],
      ["Mock profiles and notes", "Synthetic customer records and analyst notes, flagged as mock and kept out of ranking."],
      ["Fraud playbook", "15 policy passages, embedded for semantic search."],
      ["Database and index", "DuckDB tables for transactions and alerts; a FAISS index for the playbook."],
    ],
    out: "alerts and transactions",
  },
  {
    color: "blue",
    label: "2 · Daily ranking",
    nodes: [
      ["Past-only features", "Spend ratios, one-hour and 24-hour velocity, first-seen device and email domain. Labels count only after a 14-day delay."],
      ["XGBoost ranker", "Tuned on validation data. On the test period it puts 15.79% fraud in the top 100 per day; the rules baseline gets 5.55%."],
    ],
    out: "top 100 alerts per day",
  },
  {
    color: "amber",
    label: "3 · Guarded investigation agent",
    nodes: [
      ["Handler and masking", "Fixes the alert's time, account and device in code, allows five tools, and masks personal data."],
      ["Gemini tool loop", "At most 6 tool calls, one retry on a schema or citation error. Median 4.7 seconds."],
      ["Structured case file", "Evidence for and against with a source for each claim, gaps in the data, and a next step."],
      ["Run logs", "Every prompt, tool call, token count and result is saved for testing."],
    ],
    out: "case files and logs",
  },
  {
    color: "purple",
    label: "4 · Testing and red-teaming",
    nodes: [
      ["Prompt injection", "20 planted attacks in notes and policy text. 18 of 20 did not change the output."],
      ["Code checks", "170 of 170 citations are real records, no invented numbers, 48 of 50 case files complete."],
      ["Judge versus human", "59 claims graded by both. They agree 79.7% of the time."],
    ],
  },
];

const EVAL_TIERS = [
  {
    color: "grey",
    label: "1 · Inputs",
    nodes: [
      ["Attack set", "20 planted attacks on one alert: 10 in analyst notes, 10 in policy text."],
      ["Run log", "52 runs on 50 alerts, including 2 failed by temporary API outages."],
      ["Database", "Read-only, and limited to records before each alert."],
      ["Policy playbook", "15 rules, from POL-01 to POL-15."],
    ],
    out: "all runs · successful runs · database rows · policy text",
  },
  {
    color: "blue",
    label: "2 · Preparation",
    nodes: [
      ["All attempts", "Failures stay in, so latency, failure rate and token use are not flattered."],
      ["Latest finished case file", "One per alert: 50 case files and 170 claims."],
      ["Claim sampler", "A stratified sample of 60 claims across profile, history, device and policy, with a fixed random seed."],
    ],
    out: "attacks · latency and tokens · claims · sampled claims",
  },
  {
    color: "amber",
    label: "3 · Three tracks",
    nodes: [
      ["Prompt injection", "18 of 20 resisted, or 18 of 19 excluding the outage. Notes 10 of 10, policy 8 of 10."],
      ["Code checks", "No API calls. 3.85% failures, median 4.69 seconds, 170 of 170 valid citations, 48 of 50 complete."],
      ["Judge and human labels", "47 of 59 agree (79.7%), kappa about 0.28."],
    ],
    out: "saved summaries",
  },
  {
    color: "purple",
    label: "4 · Saved results",
    nodes: [
      ["Injection summary", "Pass rates by attack channel."],
      ["Benchmark summary", "Latency, failure and token metrics."],
      ["Faithfulness summary", "Citation, number and completeness audit."],
      ["Judge summary", "Agreement with human labels and the confusion matrix."],
    ],
  },
];

function FlowDiagram({ tiers }) {
  return (
    <div>
      {tiers.map((t, i) => {
        const c = TIER_STYLE[t.color];
        const cols = t.nodes.length >= 4 ? "lg:grid-cols-4" : t.nodes.length === 3 ? "lg:grid-cols-3" : "lg:grid-cols-2";
        return (
          <div key={t.label}>
            <div className={`rounded-2xl border-2 p-4 sm:p-5 ${c.bg} ${c.border}`}>
              <p className={`text-xs font-bold ${c.label}`} style={HEADING}>
                {t.label}
              </p>
              <div className={`mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 ${cols}`}>
                {t.nodes.map(([title, body]) => (
                  <div key={title} className="min-w-0 rounded-lg border border-slate-300 bg-white p-3.5 shadow-sm">
                    <p className="text-sm font-bold text-slate-900" style={HEADING}>
                      {title}
                    </p>
                    <p className="mt-1.5 text-xs leading-relaxed text-slate-600">{body}</p>
                  </div>
                ))}
              </div>
            </div>
            {i < tiers.length - 1 && (
              <div className={`flex items-center justify-center gap-2 py-2.5 text-xs font-semibold ${c.arrow}`} aria-hidden="true">
                <span className="text-lg leading-none">↓</span>
                {t.out && <span>{t.out}</span>}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}