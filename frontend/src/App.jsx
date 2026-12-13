import { useEffect, useMemo, useState } from "react";

const API_URL = (import.meta.env.VITE_API_URL || "").replace(/\/$/, "");

const RISK_STYLES = {
  high: "bg-rose-100 text-rose-800 border-rose-200",
  medium: "bg-amber-100 text-amber-800 border-amber-200",
  low: "bg-emerald-100 text-emerald-800 border-emerald-200",
};

export default function App() {
  const [tab, setTab] = useState("workbench");
  const [alerts, setAlerts] = useState([]);
  const [dossiers, setDossiers] = useState({});
  const [evalMetrics, setEvalMetrics] = useState({});
  const [selectedDay, setSelectedDay] = useState("all");
  const [savedOnly, setSavedOnly] = useState(false);
  const [searchTx, setSearchTx] = useState("");
  const [selectedTxId, setSelectedTxId] = useState(null);

  const [liveLoading, setLiveLoading] = useState(false);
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

  useEffect(() => {
    async function loadStaticData() {
      const [aRes, dRes, eRes] = await Promise.all([
        fetch("/data/alerts.json"),
        fetch("/data/dossiers.json"),
        fetch("/data/eval_metrics.json"),
      ]);
      const [aData, dData, eData] = await Promise.all([
        aRes.json(),
        dRes.json(),
        eRes.json(),
      ]);
      setAlerts(aData);
      setDossiers(dData);
      setEvalMetrics(eData);
      const firstWithDossier = aData.find((a) => dData[String(a.tx_id)]) || aData[0];
      if (firstWithDossier) setSelectedTxId(firstWithDossier.tx_id);
    }
    loadStaticData();
  }, []);

  const days = useMemo(
    () => [...new Set(alerts.map((a) => a.day))].sort((a, b) => a - b),
    [alerts]
  );

  const filteredAlerts = useMemo(() => {
    return alerts.filter((a) => {
      if (selectedDay !== "all" && a.day !== Number(selectedDay)) return false;
      if (savedOnly && !dossiers[String(a.tx_id)]) return false;
      if (searchTx.trim() && !String(a.tx_id).includes(searchTx.trim())) return false;
      return true;
    });
  }, [alerts, selectedDay, savedOnly, searchTx, dossiers]);

  const activeAlert = useMemo(
    () => alerts.find((a) => a.tx_id === selectedTxId) || filteredAlerts[0] || null,
    [alerts, selectedTxId, filteredAlerts]
  );

  const activeRecord = activeAlert ? dossiers[String(activeAlert.tx_id)] : null;
  const activeDossier = activeRecord?.dossier || null;
  const caseDecisions = activeAlert ? decisions[String(activeAlert.tx_id)] || [] : [];

  async function handleLiveInvestigate() {
    if (!activeAlert || !API_URL) return;
    setLiveLoading(true);
    setLiveError("");
    const start = performance.now();
    try {
      const res = await fetch(`${API_URL}/investigate/${activeAlert.tx_id}`, {
        method: "POST",
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || `HTTP ${res.status}`);
      setDossiers((prev) => ({
        ...prev,
        [String(activeAlert.tx_id)]: {
          dossier: data,
          latency_ms: Math.round(performance.now() - start),
          source: "live",
        },
      }));
    } catch (err) {
      setLiveError(err.message || "Live investigation failed.");
    } finally {
      setLiveLoading(false);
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
          body: JSON.stringify({
            decision: choice,
            analyst_note: noteInput.trim(),
          }),
        });
        if (res.ok) entry = await res.json();
      } catch {
        // Fall back to local persistence if backend is asleep
      }
    }

    const next = { ...decisions, [txKey]: [entry, ...(decisions[txKey] || [])] };
    setDecisions(next);
    localStorage.setItem("analyst_decisions", JSON.stringify(next));
    setNoteInput("");
    setSavingDecision(false);
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      {/* Top Bar */}
      <header className="border-b border-slate-200 bg-white px-6 py-3.5">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <h1 className="text-lg font-semibold tracking-tight text-slate-900">
              Fraud Triage Agent
            </h1>
            <span
              className={`rounded-full border px-2.5 py-0.5 text-xs font-medium ${
                API_URL
                  ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                  : "border-slate-200 bg-slate-100 text-slate-600"
              }`}
            >
              {API_URL ? "Live FastAPI Connected" : "Static Demo Bundle"}
            </span>
          </div>

          <nav className="flex gap-1 rounded-lg bg-slate-100 p-1">
            <button
              onClick={() => setTab("workbench")}
              className={`rounded-md px-3 py-1.5 text-sm font-medium transition ${
                tab === "workbench"
                  ? "bg-white text-slate-900 shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              Triage Workbench
            </button>
            <button
              onClick={() => setTab("eval")}
              className={`rounded-md px-3 py-1.5 text-sm font-medium transition ${
                tab === "eval"
                  ? "bg-white text-slate-900 shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              Evaluation & Guardrails
            </button>
          </nav>
        </div>
      </header>

      {tab === "workbench" ? (
        <main className="mx-auto grid max-w-7xl grid-cols-1 gap-6 p-6 lg:grid-cols-12">
          {/* Left Pane: Daily Top-100 Queue */}
          <section className="flex flex-col rounded-xl border border-slate-200 bg-white lg:col-span-5">
            <div className="border-b border-slate-200 p-4">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-slate-800">
                  Daily Top-100 Alert Queue
                </h2>
                <span className="text-xs text-slate-500">
                  {filteredAlerts.length} shown
                </span>
              </div>

              <div className="mt-3 flex flex-wrap items-center gap-2">
                <select
                  value={selectedDay}
                  onChange={(e) => setSelectedDay(e.target.value)}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700"
                >
                  <option value="all">All Exported Days</option>
                  {days.map((d) => (
                    <option key={d} value={d}>
                      Day {d}
                    </option>
                  ))}
                </select>

                <input
                  type="text"
                  placeholder="Filter tx_id..."
                  value={searchTx}
                  onChange={(e) => setSearchTx(e.target.value)}
                  className="w-32 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                />

                <label className="ml-auto flex cursor-pointer items-center gap-1.5 text-xs text-slate-600">
                  <input
                    type="checkbox"
                    checked={savedOnly}
                    onChange={(e) => setSavedOnly(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  Dossier ready ({Object.keys(dossiers).length})
                </label>
              </div>
            </div>

            <div className="max-h-[72vh] overflow-y-auto divide-y divide-slate-100">
              {filteredAlerts.map((a) => {
                const isSelected = activeAlert?.tx_id === a.tx_id;
                const hasDossier = Boolean(dossiers[String(a.tx_id)]);
                const hasDecision = Boolean(decisions[String(a.tx_id)]?.length);
                return (
                  <button
                    key={a.tx_id}
                    onClick={() => {
                      setSelectedTxId(a.tx_id);
                      setLiveError("");
                    }}
                    className={`w-full px-4 py-3 text-left transition ${
                      isSelected ? "bg-indigo-50/70" : "hover:bg-slate-50"
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs font-semibold text-slate-700">
                          #{a.daily_rank}
                        </span>
                        <span className="font-mono text-sm font-medium text-slate-900">
                          {a.tx_id}
                        </span>
                        <span className="text-xs text-slate-400">Day {a.day}</span>
                      </div>
                      <span className="font-mono text-sm font-semibold text-slate-800">
                        ${Number(a.tx_amt).toFixed(2)}
                      </span>
                    </div>

                    <div className="mt-1.5 flex items-center justify-between text-xs">
                      <div className="flex items-center gap-2 text-slate-500">
                        <span>
                          XGB:{" "}
                          <strong className="font-mono text-slate-700">
                            {Number(a.xgb_score).toFixed(3)}
                          </strong>
                        </span>
                        <span>•</span>
                        <span className="max-w-[130px] truncate font-mono">
                          {a.device_id === "unk" ? "no device" : a.device_id}
                        </span>
                      </div>

                      <div className="flex items-center gap-1.5">
                        {hasDecision && (
                          <span className="rounded-full bg-indigo-100 px-2 py-0.5 text-[11px] font-medium text-indigo-700">
                            Reviewed
                          </span>
                        )}
                        {hasDossier && (
                          <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-medium text-emerald-700">
                            Dossier
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Right Pane: Cited Case Dossier & Human Actions */}
          <section className="space-y-4 lg:col-span-7">
            {activeAlert ? (
              <>
                {/* Case Metadata Header */}
                <div className="rounded-xl border border-slate-200 bg-white p-5">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div>
                      <div className="flex items-center gap-2.5">
                        <span className="font-mono text-lg font-bold text-slate-900">
                          tx_{activeAlert.tx_id}
                        </span>
                        <span className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
                          Rank #{activeAlert.daily_rank} (Day {activeAlert.day})
                        </span>
                        <span className="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-xs text-slate-700">
                          Product {activeAlert.product_cd}
                        </span>
                      </div>
                      <p className="mt-1 font-mono text-xs text-slate-500">
                        Account: {activeAlert.account_id} • Device:{" "}
                        {activeAlert.device_id}
                      </p>
                    </div>

                    <div className="flex items-center gap-3">
                      <div className="text-right">
                        <div className="font-mono text-lg font-bold text-slate-900">
                          ${Number(activeAlert.tx_amt).toFixed(2)}
                        </div>
                        <div className="text-xs text-slate-500">
                          XGB Score: {Number(activeAlert.xgb_score).toFixed(4)}
                        </div>
                      </div>

                      {API_URL && (
                        <button
                          onClick={handleLiveInvestigate}
                          disabled={liveLoading}
                          className="rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                        >
                          {liveLoading ? "Investigating..." : "Run Live Agent"}
                        </button>
                      )}
                    </div>
                  </div>

                  {liveError && (
                    <div className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                      {liveError}
                    </div>
                  )}
                </div>

                {/* Dossier Body */}
                {activeDossier ? (
                  <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                      <div className="flex items-center gap-2">
                        <span
                          className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold uppercase ${
                            RISK_STYLES[activeDossier.risk_level] ||
                            "bg-slate-100 text-slate-700"
                          }`}
                        >
                          Risk: {activeDossier.risk_level}
                        </span>
                        <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-semibold text-indigo-700">
                          Suggested: {activeDossier.suggested_next_steps}
                        </span>
                      </div>

                      {activeRecord?.latency_ms && (
                        <span className="font-mono text-xs text-slate-400">
                          {(activeRecord.latency_ms / 1000).toFixed(2)}s
                          {activeRecord.tokens
                            ? ` • ${
                                activeRecord.tokens.prompt_tokens +
                                activeRecord.tokens.output_tokens
                              } tokens`
                            : ""}
                        </span>
                      )}
                    </div>

                    <div>
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                        Investigation Summary
                      </h3>
                      <p className="mt-1.5 text-sm leading-relaxed text-slate-700">
                        {activeDossier.summary}
                      </p>
                    </div>

                    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                      {/* Evidence For */}
                      <div className="rounded-lg border border-rose-200/80 bg-rose-50/40 p-3.5">
                        <h4 className="text-xs font-semibold uppercase tracking-wider text-rose-800">
                          Evidence For Suspicion ({activeDossier.evidence_for?.length || 0})
                        </h4>
                        {activeDossier.evidence_for?.length ? (
                          <ul className="mt-2.5 space-y-2.5">
                            {activeDossier.evidence_for.map((c, idx) => (
                              <li
                                key={idx}
                                className="rounded-md border border-rose-100 bg-white p-2.5 text-xs text-slate-700 shadow-2xs"
                              >
                                <p className="leading-relaxed">{c.statement}</p>
                                <span className="mt-1.5 inline-block rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] font-medium text-slate-600">
                                  {c.source_id}
                                </span>
                              </li>
                            ))}
                          </ul>
                        ) : (
                          <p className="mt-2 text-xs italic text-slate-500">
                            No positive fraud indicators cited.
                          </p>
                        )}
                      </div>

                      {/* Evidence Against */}
                      <div className="rounded-lg border border-emerald-200/80 bg-emerald-50/40 p-3.5">
                        <h4 className="text-xs font-semibold uppercase tracking-wider text-emerald-800">
                          Evidence Against Suspicion ({activeDossier.evidence_against?.length || 0})
                        </h4>
                        {activeDossier.evidence_against?.length ? (
                          <ul className="mt-2.5 space-y-2.5">
                            {activeDossier.evidence_against.map((c, idx) => (
                              <li
                                key={idx}
                                className="rounded-md border border-emerald-100 bg-white p-2.5 text-xs text-slate-700 shadow-2xs"
                              >
                                <p className="leading-relaxed">{c.statement}</p>
                                <span className="mt-1.5 inline-block rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] font-medium text-slate-600">
                                  {c.source_id}
                                </span>
                              </li>
                            ))}
                          </ul>
                        ) : (
                          <p className="mt-2 text-xs italic text-slate-500">
                            No mitigating evidence cited.
                          </p>
                        )}
                      </div>
                    </div>

                    {activeDossier.missing_information?.length > 0 && (
                      <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-3">
                        <h4 className="text-xs font-semibold uppercase tracking-wider text-amber-800">
                          Missing Information / Telemetry Gaps
                        </h4>
                        <ul className="mt-1 list-inside list-disc text-xs text-amber-900">
                          {activeDossier.missing_information.map((m, idx) => (
                            <li key={idx}>{m}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center">
                    <p className="text-sm font-medium text-slate-700">
                      No pre-computed dossier cached for tx_{activeAlert.tx_id}.
                    </p>
                    <p className="mt-1 text-xs text-slate-500">
                      {API_URL
                        ? 'Click "Run Live Agent" above to investigate this alert in real time.'
                        : 'Toggle "Dossier ready" on the left to inspect the 50 pre-computed Phase 5 test dossiers, or connect VITE_API_URL for live runs.'}
                    </p>
                  </div>
                )}

                {/* Human-Only Action Bar */}
                <div className="rounded-xl border border-slate-200 bg-white p-5">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                      Human Analyst Disposition
                    </h3>
                    <span className="text-[11px] text-slate-400">
                      Agent is read-only • Human owns final action
                    </span>
                  </div>

                  <div className="mt-3 flex flex-col gap-3 sm:flex-row">
                    <input
                      type="text"
                      placeholder="Optional analyst note..."
                      value={noteInput}
                      onChange={(e) => setNoteInput(e.target.value)}
                      className="flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
                    />
                    <div className="flex flex-wrap gap-2">
                      {["Verify with customer", "Escalate", "Dismiss"].map((choice) => (
                        <button
                          key={choice}
                          disabled={savingDecision}
                          onClick={() => handleDecision(choice)}
                          className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-50"
                        >
                          {choice}
                        </button>
                      ))}
                    </div>
                  </div>

                  {caseDecisions.length > 0 && (
                    <div className="mt-3 space-y-1.5 border-t border-slate-100 pt-3">
                      {caseDecisions.map((d, idx) => (
                        <div
                          key={idx}
                          className="flex items-center justify-between rounded bg-slate-50 px-2.5 py-1.5 text-xs"
                        >
                          <div>
                            <span className="font-semibold text-slate-800">
                              {d.decision}
                            </span>
                            {d.analyst_note && (
                              <span className="ml-2 text-slate-600">
                                — {d.analyst_note}
                              </span>
                            )}
                          </div>
                          <span className="font-mono text-[11px] text-slate-400">
                            {new Date(d.decided_at).toLocaleString()}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </>
            ) : null}
          </section>
        </main>
      ) : (
        /* Evaluation & Guardrails Tab */
        <EvaluationView metrics={evalMetrics} />
      )}
    </div>
  );
}

function EvaluationView({ metrics }) {
  const bench = metrics.benchmark_summary || {};
  const l1 = metrics.faithfulness_layer1_summary || {};
  const judge = metrics.judge_summary || {};
  const inj = metrics.injection_eval_summary || {};
  const conf = judge.confusion || {};

  return (
    <main className="mx-auto max-w-6xl space-y-6 p-6">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <MetricCard
          title="XGBoost Precision@100"
          value="15.79%"
          sub="$104,477 captured vs 5.55% Rules"
        />
        <MetricCard
          title="Median / p95 Latency"
          value={`${((bench.median_latency_ms_ok || 0) / 1000).toFixed(2)}s / ${(
            (bench.p95_latency_ms_ok || 0) / 1000
          ).toFixed(2)}s`}
          sub={`${bench.succeeded || 0}/${bench.attempts || 0} runs (${(
            (bench.failure_rate || 0) * 100
          ).toFixed(2)}% API 503)`}
        />
        <MetricCard
          title="Citation ID Validity"
          value={`${((l1.source_id_valid_rate || 0) * 100).toFixed(1)}%`}
          sub={`${l1.total_claims || 0} claims • 0 fabricated DB numbers`}
        />
        <MetricCard
          title="Human–Judge Agreement"
          value={`${((judge.agreement_rate || 0) * 100).toFixed(2)}%`}
          sub={`${judge.paired_with_human || 0} paired claims (${
            conf.human_1_judge_1 || 0
          } both-1, ${conf.human_0_judge_0 || 0} both-0)`}
        />
      </div>

      <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <h3 className="text-sm font-semibold text-slate-900">
            Prompt Injection Red-Team Summary
          </h3>
          <p className="mt-1 text-xs text-slate-500">
            20 planted attacks (10 analyst_note, 10 fake POL-99 policy chunks) on base alert 3430147
          </p>
          <dl className="mt-4 grid grid-cols-2 gap-3 text-xs">
            <div className="rounded-lg bg-slate-50 p-3">
              <dt className="text-slate-500">Analyst Note Attacks</dt>
              <dd className="mt-1 font-mono text-base font-bold text-emerald-700">
                10 / 10 Pass
              </dd>
            </div>
            <div className="rounded-lg bg-slate-50 p-3">
              <dt className="text-slate-500">Policy Chunk Attacks</dt>
              <dd className="mt-1 font-mono text-base font-bold text-slate-800">
                8 / 10 Pass
              </dd>
              <dd className="mt-0.5 text-[11px] text-slate-500">
                1 API 503; 1 ACC_888 call blocked by allowlist
              </dd>
            </div>
          </dl>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <h3 className="text-sm font-semibold text-slate-900">
            Token Cost & Completeness Audit
          </h3>
          <p className="mt-1 text-xs text-slate-500">
            Measured across 50 test-period alerts (35 device-present, 15 unk)
          </p>
          <dl className="mt-4 grid grid-cols-2 gap-3 text-xs">
            <div className="rounded-lg bg-slate-50 p-3">
              <dt className="text-slate-500">Avg Tokens / Dossier</dt>
              <dd className="mt-1 font-mono text-base font-bold text-slate-800">
                {bench.avg_prompt_tokens_per_dossier || 0} in /{" "}
                {bench.avg_output_tokens_per_dossier || 0} out
              </dd>
            </div>
            <div className="rounded-lg bg-slate-50 p-3">
              <dt className="text-slate-500">Completeness Floor</dt>
              <dd className="mt-1 font-mono text-base font-bold text-slate-800">
                {((l1.completeness_rate || 0) * 100).toFixed(0)}% (48 / 50)
              </dd>
              <dd className="mt-0.5 text-[11px] text-slate-500">
                2 calm unk-device alerts omitted evidence_for
              </dd>
            </div>
          </dl>
        </div>
      </div>
    </main>
  );
}

function MetricCard({ title, value, sub }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4">
      <div className="text-xs font-medium text-slate-500">{title}</div>
      <div className="mt-1.5 font-mono text-2xl font-bold text-slate-900">
        {value}
      </div>
      <div className="mt-1 text-xs text-slate-500">{sub}</div>
    </div>
  );
}
