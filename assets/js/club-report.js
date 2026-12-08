(function () {
  const money = n => n == null ? '—' : Number(n).toLocaleString('he-IL', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
  const signed = n => (n > 0 ? '+' : '') + money(n);
  const date = t => new Date(t).toLocaleDateString('he-IL', {
    timeZone: 'Asia/Jerusalem'
  });
  async function office(data) {
    const service = ['transfer', 'history', 'report'].includes(data.op) ? 'rkCashierTransfer' : 'rkClubOffice';
    return (await window.fb.httpsCallable(window.fb.functions, service)(data)).data;
  }
  function Report({
    standalone = false
  }) {
    const {
      useState,
      useEffect
    } = React;
    const [period, setPeriod] = useState(''),
      [data, setData] = useState(null),
      [error, setError] = useState(''),
      [refresh, setRefresh] = useState(0);
    const [from, F] = useState(''),
      [to, T] = useState(''),
      [range, Range] = useState(null);
    const [q, setQ] = useState(''),
      [page, setPage] = useState('players'),
      [agent, setAgent] = useState('');
    useEffect(() => {
      let live = true;
      setData(null);
      setError('');
      office({
        op: 'report',
        cycle: period,
        ...(range || {})
      }).then(r => {
        if (live) setData(r);
      }).catch(e => {
        if (live) setError(e.code === 'functions/permission-denied' ? 'נדרשת הרשאה לצפייה בדוח' : 'טעינת דוח ההתחשבנות נכשלה. אפשר לנסות לרענן.');
      });
      return () => {
        live = false;
      };
    }, [period, range, refresh]);
    const rows = data?.rows || [],
      agents = rows.filter(r => r.role === 'agent');
    const canSeeRake = data?.canSeeRake === true;
    const fields = [['name', 'שחקן'], ['result', 'תוצאת המחזור'], ...(canSeeRake ? [['rake', 'רייק']] : []), ['id', 'מזהה'], ['cash', 'שולחנות'], ['tournament', 'טורנירים'], ['adjust', 'התאמות'], ['deposits', 'טעינות'], ['withdrawals', 'משיכות'], ['onTables', 'בשולחנות'], ['balance', 'בארנק']];
    const filtered = rows.filter(r => (!agent || r.agent === agent || r.uid === agent) && [r.name, r.id].some(s => String(s).toLowerCase().includes(q.trim().toLowerCase())));
    const sum = (list, k) => list.some(r => r[k] == null) ? null : list.reduce((n, r) => n + Math.round((r[k] || 0) * 100), 0) / 100;
    const agentRows = agents.map(a => {
      const kids = rows.filter(r => r.agent === a.uid || r.uid === a.uid);
      return {
        name: a.name,
        id: a.id,
        uid: a.uid,
        count: kids.length,
        result: sum(kids, 'result'),
        commission: a.commission || 0,
        total: sum(kids, 'result') + (a.commission || 0)
      };
    });
    const groupFields = [['name', 'סוכן'], ['id', 'מזהה'], ['count', 'שחקנים'], ['result', 'תוצאת שחקנים'], ['commission', 'עמלת סוכן'], ['total', 'התחשבנות מול המועדון']];
    const col = page === 'agents' ? groupFields : fields,
      list = page === 'agents' ? agentRows.filter(a => (!agent || a.uid === agent) && [a.name, a.id].some(s => String(s).includes(q.trim()))) : filtered;
    const title = range ? 'דוח לפי תאריכים' : period ? 'מחזור ' + period : 'המחזור הנוכחי';
    const showRakeTotal = canSeeRake && page === 'players';
    const kpis = [['result', 'תוצאת משחק', signed(sum(filtered, 'result'))], ...(showRakeTotal ? [['rake', 'סה״כ רייק', money(sum(filtered, 'rake'))]] : []), ['balance', 'בארנק', money(sum(filtered, 'balance'))], ['onTables', 'בשולחנות', money(sum(filtered, 'onTables'))]];
    function download() {
      const sheet = {
        name: page === 'agents' ? 'סוכנים' : 'שחקנים',
        notes: ['RUMMIKUBE · התחשבנות מועדון', title, date(data.start) + ' – ' + date(data.end || Date.now()), 'כל הסכומים בצ׳יפים של משחק'],
        columns: col.map(([k, label]) => ({
          label,
          width: k === 'name' ? 28 : 20,
          money: !['name', 'id', 'count'].includes(k)
        })),
        rows: list.map(r => col.map(([k]) => r[k])),
        totals: col.map(([k]) => k === 'name' ? 'סה״כ' : k === 'id' ? '' : sum(list, k))
      };
      const {
        blob
      } = window.rkWorkbook({
        sheets: [sheet],
        filename: 'report.xlsx'
      });
      const u = URL.createObjectURL(blob),
        a = document.createElement('a');
      a.href = u;
      a.download = 'RUMMIKUBE-' + sheet.name + '-' + (period || data.number) + '.xlsx';
      a.click();
      setTimeout(() => URL.revokeObjectURL(u), 10000);
    }
    return React.createElement("section", {
      dir: "rtl",
      className: "rk-office-report"
    }, React.createElement("header", null, React.createElement("div", null, standalone && React.createElement("a", {
      href: "/?v=lobby"
    }, "\u05D7\u05D6\u05E8\u05D4 \u05DC\u05DC\u05D5\u05D1\u05D9 \u2190"), React.createElement("h1", null, "\u05D4\u05EA\u05D7\u05E9\u05D1\u05E0\u05D5\u05EA \u05D4\u05DE\u05D5\u05E2\u05D3\u05D5\u05DF"), canSeeRake && React.createElement("a", {
      href: "/backoffice.html?view=summary"
    }, "\u05E1\u05D9\u05DB\u05D5\u05DD \u05D5\u05E1\u05D2\u05D9\u05E8\u05EA \u05DE\u05D7\u05D6\u05D5\u05E8")), React.createElement("button", {
      onClick: () => setRefresh(n => n + 1)
    }, "\u05E8\u05E2\u05E0\u05D5\u05DF")), error && React.createElement("p", {
      role: "alert"
    }, error), !data && !error && React.createElement("p", {
      role: "status"
    }, "\u05D8\u05D5\u05E2\u05DF \u05D3\u05D5\u05D7\u2026"), data && React.createElement(React.Fragment, null, React.createElement("div", {
      className: "office-filters"
    }, React.createElement("label", null, "\u05DE\u05D7\u05D6\u05D5\u05E8 ", React.createElement("select", {
      value: period,
      onChange: e => {
        setPeriod(e.target.value);
        Range(null);
      }
    }, React.createElement("option", {
      value: ""
    }, "\u05D4\u05DE\u05D7\u05D6\u05D5\u05E8 \u05D4\u05E0\u05D5\u05DB\u05D7\u05D9"), data.periods.map(p => React.createElement("option", {
      key: p.number,
      value: p.number
    }, "\u05DE\u05D7\u05D6\u05D5\u05E8 ", p.number, " \xB7 ", date(p.start), " \u05E2\u05D3 ", date(p.end))))), React.createElement("span", null, date(data.start), " \u2013 ", data.end ? date(data.end) : 'היום')), !period && data.level !== 'player' && React.createElement("form", {
      className: "office-filters",
      onSubmit: e => {
        e.preventDefault();
        if (from > to) {
          setError('תאריך ההתחלה מאוחר מתאריך הסיום');
          return;
        }
        Range({
          from,
          to
        });
      }
    }, React.createElement("label", null, "\u05DE\u05EA\u05D0\u05E8\u05D9\u05DA ", React.createElement("input", {
      type: "date",
      required: true,
      value: from,
      onChange: e => F(e.target.value)
    })), React.createElement("label", null, "\u05E2\u05D3 \u05EA\u05D0\u05E8\u05D9\u05DA ", React.createElement("input", {
      type: "date",
      required: true,
      min: from,
      value: to,
      onChange: e => T(e.target.value)
    })), React.createElement("button", null, "\u05D4\u05E6\u05D2 \u05D8\u05D5\u05D5\u05D7"), range && React.createElement("button", {
      type: "button",
      onClick: () => {
        F('');
        T('');
        Range(null);
      }
    }, "\u05D7\u05D6\u05E8\u05D4 \u05DC\u05DE\u05D7\u05D6\u05D5\u05E8")), React.createElement("div", {
      className: "office-kpis",
      "data-show-rake": showRakeTotal || undefined
    }, kpis.map(([k, label, value]) => React.createElement("div", {
      key: k,
      "data-field": k
    }, React.createElement("small", null, label), React.createElement("strong", {
      dir: "ltr"
    }, value)))), showRakeTotal && filtered.some(r => r.rake === null) && React.createElement("p", null, "\u05D7\u05E1\u05E8 \u05E8\u05D9\u05E9\u05D5\u05DD \u05E8\u05D9\u05D9\u05E7 \u05D0\u05D9\u05E9\u05D9 \u05D1\u05D7\u05DC\u05E7 \u05DE\u05D4\u05DE\u05E9\u05D7\u05E7\u05D9\u05DD. \u05D4\u05DE\u05E7\u05E3 \u05DE\u05E1\u05DE\u05DF \u05E1\u05DB\u05D5\u05DD \u05E9\u05D0\u05D9\u05E0\u05D5 \u05DE\u05DC\u05D0."), React.createElement("nav", {
      className: "office-tabs"
    }, React.createElement("button", {
      "aria-pressed": page === 'players',
      onClick: () => setPage('players')
    }, "\u05EA\u05D5\u05E6\u05D0\u05D5\u05EA \u05E9\u05D7\u05E7\u05E0\u05D9\u05DD"), data.level !== 'player' && React.createElement("button", {
      "aria-pressed": page === 'agents',
      onClick: () => setPage('agents')
    }, "\u05D4\u05EA\u05D7\u05E9\u05D1\u05E0\u05D5\u05EA \u05E1\u05D5\u05DB\u05E0\u05D9\u05DD")), React.createElement("div", {
      className: "office-filters"
    }, React.createElement("input", {
      "aria-label": "\u05D7\u05D9\u05E4\u05D5\u05E9 \u05D1\u05D3\u05D5\u05D7",
      placeholder: "\u05D7\u05D9\u05E4\u05D5\u05E9 \u05DC\u05E4\u05D9 \u05E9\u05DD \u05D0\u05D5 \u05DE\u05D6\u05D4\u05D4",
      value: q,
      onChange: e => setQ(e.target.value)
    }), agents.length > 0 && React.createElement("select", {
      "aria-label": "\u05E1\u05D5\u05DB\u05DF",
      value: agent,
      onChange: e => setAgent(e.target.value)
    }, React.createElement("option", {
      value: ""
    }, "\u05DB\u05DC \u05D4\u05E1\u05D5\u05DB\u05E0\u05D9\u05DD"), agents.map(a => React.createElement("option", {
      key: a.uid,
      value: a.uid
    }, a.name))), React.createElement("button", {
      onClick: download
    }, "\u05D9\u05D9\u05E6\u05D5\u05D0 \u05DC\u05D0\u05E7\u05E1\u05DC"), React.createElement("button", {
      onClick: () => window.print()
    }, "\u05D4\u05D3\u05E4\u05E1\u05D4")), React.createElement("div", {
      className: "office-grid"
    }, React.createElement("table", {
      "data-view": page
    }, React.createElement("thead", null, React.createElement("tr", null, col.map(([k, l]) => React.createElement("th", {
      key: k,
      "data-field": k,
      scope: "col"
    }, l)))), React.createElement("tbody", null, list.map(r => React.createElement("tr", {
      key: r.uid
    }, col.map(([k]) => React.createElement("td", {
      key: k,
      "data-field": k
    }, k === 'name' && page === 'agents' ? React.createElement("button", {
      onClick: () => {
        setAgent(r.uid);
        setPage('players');
        setQ('');
      }
    }, r.name) : typeof r[k] === 'number' ? React.createElement("bdi", null, ['result', 'total', 'adjust', 'cash', 'tournament'].includes(k) ? signed(r[k]) : k === 'count' ? r[k] : money(r[k])) : r[k] || '—')))))), !list.length && React.createElement("p", null, "\u05D0\u05D9\u05DF \u05E8\u05E9\u05D5\u05DE\u05D5\u05EA \u05DC\u05D4\u05E6\u05D2\u05D4")), React.createElement("footer", null, React.createElement("a", {
      href: "/backoffice.html?legacy=1"
    }, "\u05D0\u05E8\u05DB\u05D9\u05D5\u05DF \u05D3\u05D5\u05D7\u05D5\u05EA \u05E9\u05D1\u05D5\u05E2\u05D9\u05D9\u05DD"))));
  }
  window.RackOffice = {
    Report,
    office
  };
})();
