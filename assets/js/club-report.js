(function() {
  const money = (n) => Number(n || 0).toLocaleString("he-IL", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const signed = (n) => (n > 0 ? "+" : "") + money(n);
  const date = (t) => new Date(t).toLocaleDateString("he-IL", { timeZone: "Asia/Jerusalem" });
  async function office(data) {
    const service = ['transfer', 'history'].includes(data.op) ? 'rkCashierTransfer' : 'rkClubOffice';
    return (await window.fb.httpsCallable(window.fb.functions, service)(data)).data;
  }
  function Report({ standalone = false }) {
    const { useState, useEffect } = React;
    const [period, setPeriod] = useState(""), [data, setData] = useState(null), [error, setError] = useState(""), [refresh, setRefresh] = useState(0);
    const [from, F] = useState(""), [to, T] = useState(""), [range, Range] = useState(null);
    const [q, setQ] = useState(""), [page, setPage] = useState("players"), [agent, setAgent] = useState(""), [busy, setBusy] = useState(false);
    useEffect(() => {
      let live = true;
      setData(null);
      setError("");
      office({ op: "report", cycle: period, ...range || {} }).then((r) => {
        if (live) setData(r);
      }).catch((e) => {
        if (live) setError(e.message);
      });
      return () => {
        live = false;
      };
    }, [period, range, refresh]);
    const rows = data?.rows || [], agents = rows.filter((r) => r.role === "agent");
    const canSeeRake = data?.level !== "player";
    const fields = [["name", "\u05E9\u05D7\u05E7\u05DF"], ["result", "\u05EA\u05D5\u05E6\u05D0\u05EA \u05D4\u05DE\u05D7\u05D6\u05D5\u05E8"], ...canSeeRake ? [["rake", "\u05E8\u05D9\u05D9\u05E7"]] : [], ["id", "\u05DE\u05D6\u05D4\u05D4"], ["cash", "\u05E9\u05D5\u05DC\u05D7\u05E0\u05D5\u05EA"], ["tournament", "\u05D8\u05D5\u05E8\u05E0\u05D9\u05E8\u05D9\u05DD"], ["adjust", "\u05D4\u05EA\u05D0\u05DE\u05D5\u05EA"], ["deposits", "\u05D8\u05E2\u05D9\u05E0\u05D5\u05EA"], ["withdrawals", "\u05DE\u05E9\u05D9\u05DB\u05D5\u05EA"], ["onTables", "\u05D1\u05E9\u05D5\u05DC\u05D7\u05E0\u05D5\u05EA"], ["balance", "\u05D1\u05D0\u05E8\u05E0\u05E7"]];
    const filtered = rows.filter((r) => (!agent || r.agent === agent || r.uid === agent) && [r.name, r.id].some((s) => String(s).toLowerCase().includes(q.trim().toLowerCase())));
    const sum = (list2, k) => list2.reduce((n, r) => n + Math.round((r[k] || 0) * 100), 0) / 100;
    const agentRows = agents.map((a) => {
      const kids = rows.filter((r) => r.agent === a.uid);
      return { name: a.name, id: a.id, uid: a.uid, count: kids.length, result: sum(kids, "result"), commission: a.commission || 0, total: sum(kids, "result") + (a.commission || 0) };
    });
    const groupFields = [["name", "\u05E1\u05D5\u05DB\u05DF"], ["id", "\u05DE\u05D6\u05D4\u05D4"], ["count", "\u05E9\u05D7\u05E7\u05E0\u05D9\u05DD"], ["result", "\u05EA\u05D5\u05E6\u05D0\u05EA \u05E9\u05D7\u05E7\u05E0\u05D9\u05DD"], ["commission", "\u05E2\u05DE\u05DC\u05EA \u05E1\u05D5\u05DB\u05DF"], ["total", "\u05D4\u05EA\u05D7\u05E9\u05D1\u05E0\u05D5\u05EA \u05DE\u05D5\u05DC \u05D4\u05DE\u05D5\u05E2\u05D3\u05D5\u05DF"]];
    const col = page === "agents" ? groupFields : fields, list = page === "agents" ? agentRows.filter((a) => (!agent || a.uid === agent) && [a.name, a.id].some((s) => String(s).includes(q.trim()))) : filtered;
    const title = range ? "\u05D3\u05D5\u05D7 \u05DC\u05E4\u05D9 \u05EA\u05D0\u05E8\u05D9\u05DB\u05D9\u05DD" : period ? "\u05DE\u05D7\u05D6\u05D5\u05E8 " + period : "\u05D4\u05DE\u05D7\u05D6\u05D5\u05E8 \u05D4\u05E0\u05D5\u05DB\u05D7\u05D9";
    const showRakeTotal = canSeeRake && page === "players";
    const kpis = [
      ["result", "\u05EA\u05D5\u05E6\u05D0\u05EA \u05DE\u05E9\u05D7\u05E7", signed(sum(filtered, "result"))],
      ...showRakeTotal ? [["rake", "\u05E1\u05D4\u05F4\u05DB \u05E8\u05D9\u05D9\u05E7", money(sum(filtered, "rake"))]] : [],
      ["balance", "\u05D1\u05D0\u05E8\u05E0\u05E7", money(sum(filtered, "balance"))],
      ["onTables", "\u05D1\u05E9\u05D5\u05DC\u05D7\u05E0\u05D5\u05EA", money(sum(filtered, "onTables"))]
    ];
    function download() {
      const sheet = { name: page === "agents" ? "\u05E1\u05D5\u05DB\u05E0\u05D9\u05DD" : "\u05E9\u05D7\u05E7\u05E0\u05D9\u05DD", notes: ["RUMMIKUBE \xB7 \u05D4\u05EA\u05D7\u05E9\u05D1\u05E0\u05D5\u05EA \u05DE\u05D5\u05E2\u05D3\u05D5\u05DF", title, date(data.start) + " \u2013 " + date(data.end || Date.now()), "\u05DB\u05DC \u05D4\u05E1\u05DB\u05D5\u05DE\u05D9\u05DD \u05D1\u05E6\u05F3\u05D9\u05E4\u05D9\u05DD \u05E9\u05DC \u05DE\u05E9\u05D7\u05E7"], columns: col.map(([k, label]) => ({ label, width: k === "name" ? 28 : 20, money: !["name", "id", "count"].includes(k) })), rows: list.map((r) => col.map(([k]) => r[k])), totals: col.map(([k]) => k === "name" ? "\u05E1\u05D4\u05F4\u05DB" : k === "id" ? "" : sum(list, k)) };
      const { blob } = window.rkWorkbook({ sheets: [sheet], filename: "report.xlsx" });
      const u = URL.createObjectURL(blob), a = document.createElement("a");
      a.href = u;
      a.download = "RUMMIKUBE-" + sheet.name + "-" + (period || data.number) + ".xlsx";
      a.click();
      setTimeout(() => URL.revokeObjectURL(u), 1e4);
    }
    async function closeCycle() {
      if (!data || busy || !window.confirm("\u05DC\u05E1\u05D2\u05D5\u05E8 \u05D0\u05EA \u05DE\u05D7\u05D6\u05D5\u05E8 " + data.number + " \u05D5\u05DC\u05E9\u05DE\u05D5\u05E8 \u05D3\u05D5\u05D7 \u05E1\u05D5\u05E4\u05D9? \u05D4\u05DE\u05D7\u05D6\u05D5\u05E8 \u05D4\u05D1\u05D0 \u05D9\u05EA\u05D7\u05D9\u05DC \u05DE\u05D9\u05D3.")) return;
      setBusy(true);
      try {
        await office({ op: "close", number: data.number, start: data.start });
        setRefresh((n) => n + 1);
      } catch (e) {
        setError(e.message);
      } finally {
        setBusy(false);
      }
    }
    return /* @__PURE__ */ React.createElement("section", { dir: "rtl", className: "rk-office-report" }, /* @__PURE__ */ React.createElement("header", null, /* @__PURE__ */ React.createElement("div", null, standalone && /* @__PURE__ */ React.createElement("a", { href: "/?v=lobby" }, "\u05D7\u05D6\u05E8\u05D4 \u05DC\u05DC\u05D5\u05D1\u05D9 \u2190"), /* @__PURE__ */ React.createElement("h1", null, "\u05D4\u05EA\u05D7\u05E9\u05D1\u05E0\u05D5\u05EA \u05D4\u05DE\u05D5\u05E2\u05D3\u05D5\u05DF")), /* @__PURE__ */ React.createElement("button", { onClick: () => setRefresh((n) => n + 1) }, "\u05E8\u05E2\u05E0\u05D5\u05DF")), error && /* @__PURE__ */ React.createElement("p", { role: "alert" }, error), !data && !error && /* @__PURE__ */ React.createElement("p", { role: "status" }, "\u05D8\u05D5\u05E2\u05DF \u05D3\u05D5\u05D7\u2026"), data && /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("div", { className: "office-filters" }, /* @__PURE__ */ React.createElement("label", null, "\u05DE\u05D7\u05D6\u05D5\u05E8 ", /* @__PURE__ */ React.createElement("select", { value: period, onChange: (e) => {
      setPeriod(e.target.value);
      Range(null);
    } }, /* @__PURE__ */ React.createElement("option", { value: "" }, "\u05D4\u05DE\u05D7\u05D6\u05D5\u05E8 \u05D4\u05E0\u05D5\u05DB\u05D7\u05D9"), data.periods.map((p) => /* @__PURE__ */ React.createElement("option", { key: p.id, value: p.id }, "\u05DE\u05D7\u05D6\u05D5\u05E8 ", p.number, " \xB7 ", date(p.start), " \u05E2\u05D3 ", date(p.end))))), /* @__PURE__ */ React.createElement("span", null, date(data.start), " \u2013 ", data.end ? date(data.end) : "\u05D4\u05D9\u05D5\u05DD")), !period && data.level !== "player" && /* @__PURE__ */ React.createElement("form", { className: "office-filters", onSubmit: (e) => {
      e.preventDefault();
      if (from > to) {
        setError("\u05EA\u05D0\u05E8\u05D9\u05DA \u05D4\u05D4\u05EA\u05D7\u05DC\u05D4 \u05DE\u05D0\u05D5\u05D7\u05E8 \u05DE\u05EA\u05D0\u05E8\u05D9\u05DA \u05D4\u05E1\u05D9\u05D5\u05DD");
        return;
      }
      Range({ from, to });
    } }, /* @__PURE__ */ React.createElement("label", null, "\u05DE\u05EA\u05D0\u05E8\u05D9\u05DA ", /* @__PURE__ */ React.createElement("input", { type: "date", required: true, value: from, onChange: (e) => F(e.target.value) })), /* @__PURE__ */ React.createElement("label", null, "\u05E2\u05D3 \u05EA\u05D0\u05E8\u05D9\u05DA ", /* @__PURE__ */ React.createElement("input", { type: "date", required: true, min: from, value: to, onChange: (e) => T(e.target.value) })), /* @__PURE__ */ React.createElement("button", null, "\u05D4\u05E6\u05D2 \u05D8\u05D5\u05D5\u05D7"), range && /* @__PURE__ */ React.createElement("button", { type: "button", onClick: () => {
      F("");
      T("");
      Range(null);
    } }, "\u05D7\u05D6\u05E8\u05D4 \u05DC\u05DE\u05D7\u05D6\u05D5\u05E8")), /* @__PURE__ */ React.createElement("div", { className: "office-kpis", "data-show-rake": showRakeTotal || void 0 }, kpis.map(([k, label, value]) => /* @__PURE__ */ React.createElement("div", { key: k, "data-field": k }, /* @__PURE__ */ React.createElement("small", null, label), /* @__PURE__ */ React.createElement("strong", { dir: "ltr" }, value)))), /* @__PURE__ */ React.createElement("nav", { className: "office-tabs" }, /* @__PURE__ */ React.createElement("button", { "aria-pressed": page === "players", onClick: () => setPage("players") }, "\u05EA\u05D5\u05E6\u05D0\u05D5\u05EA \u05E9\u05D7\u05E7\u05E0\u05D9\u05DD"), data.level !== "player" && /* @__PURE__ */ React.createElement("button", { "aria-pressed": page === "agents", onClick: () => setPage("agents") }, "\u05D4\u05EA\u05D7\u05E9\u05D1\u05E0\u05D5\u05EA \u05E1\u05D5\u05DB\u05E0\u05D9\u05DD")), /* @__PURE__ */ React.createElement("div", { className: "office-filters" }, /* @__PURE__ */ React.createElement("input", { "aria-label": "\u05D7\u05D9\u05E4\u05D5\u05E9 \u05D1\u05D3\u05D5\u05D7", placeholder: "\u05D7\u05D9\u05E4\u05D5\u05E9 \u05DC\u05E4\u05D9 \u05E9\u05DD \u05D0\u05D5 \u05DE\u05D6\u05D4\u05D4", value: q, onChange: (e) => setQ(e.target.value) }), agents.length > 0 && /* @__PURE__ */ React.createElement("select", { "aria-label": "\u05E1\u05D5\u05DB\u05DF", value: agent, onChange: (e) => setAgent(e.target.value) }, /* @__PURE__ */ React.createElement("option", { value: "" }, "\u05DB\u05DC \u05D4\u05E1\u05D5\u05DB\u05E0\u05D9\u05DD"), agents.map((a) => /* @__PURE__ */ React.createElement("option", { key: a.uid, value: a.uid }, a.name))), /* @__PURE__ */ React.createElement("button", { onClick: download }, "\u05D9\u05D9\u05E6\u05D5\u05D0 \u05DC\u05D0\u05E7\u05E1\u05DC"), /* @__PURE__ */ React.createElement("button", { onClick: () => window.print() }, "\u05D4\u05D3\u05E4\u05E1\u05D4")), /* @__PURE__ */ React.createElement("div", { className: "office-grid" }, /* @__PURE__ */ React.createElement("table", { "data-view": page }, /* @__PURE__ */ React.createElement("thead", null, /* @__PURE__ */ React.createElement("tr", null, col.map(([k, l]) => /* @__PURE__ */ React.createElement("th", { key: k, "data-field": k, scope: "col" }, l)))), /* @__PURE__ */ React.createElement("tbody", null, list.map((r) => /* @__PURE__ */ React.createElement("tr", { key: r.uid }, col.map(([k]) => /* @__PURE__ */ React.createElement("td", { key: k, "data-field": k }, k === "name" && page === "agents" ? /* @__PURE__ */ React.createElement("button", { onClick: () => {
      setAgent(r.uid);
      setPage("players");
      setQ("");
    } }, r.name) : typeof r[k] === "number" ? /* @__PURE__ */ React.createElement("bdi", null, ["result", "total", "adjust", "cash", "tournament"].includes(k) ? signed(r[k]) : k === "count" ? r[k] : money(r[k])) : r[k] || "\u2014")))))), !list.length && /* @__PURE__ */ React.createElement("p", null, "\u05D0\u05D9\u05DF \u05E8\u05E9\u05D5\u05DE\u05D5\u05EA \u05DC\u05D4\u05E6\u05D2\u05D4")), /* @__PURE__ */ React.createElement("footer", null, !period && !range && data.level === "manager" && /* @__PURE__ */ React.createElement("button", { disabled: busy, onClick: closeCycle }, "\u05E1\u05D2\u05D9\u05E8\u05EA \u05DE\u05D7\u05D6\u05D5\u05E8"), /* @__PURE__ */ React.createElement("a", { href: "/backoffice.html?legacy=1" }, "\u05D0\u05E8\u05DB\u05D9\u05D5\u05DF \u05D3\u05D5\u05D7\u05D5\u05EA \u05E9\u05D1\u05D5\u05E2\u05D9\u05D9\u05DD"))));
  }
  window.RackOffice = { Report, office };
})();
