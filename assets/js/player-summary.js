(function () {
  const format = new Intl.NumberFormat('en-US', {
    maximumFractionDigits: 2
  });
  const date = at => new Intl.DateTimeFormat('he-IL', {
    timeZone: 'Asia/Jerusalem'
  }).format(at);
  const columns = ['שחקן', 'מספר ניצחונות', 'מספר הפסדים', 'סכום הזכיות', 'סכום ההפסדים', 'תוצאה נטו בצ׳יפים', 'רייק מחושב'];
  const heading = [['שחקן'], ['מספר', 'ניצחונות'], ['מספר', 'הפסדים'], ['סכום', 'הזכיות'], ['סכום', 'ההפסדים'], ['תוצאה נטו', 'בצ׳יפים'], ['רייק', 'מחושב']];
  const amount = n => n === null ? '—' : format.format(n / 100).replace('-', '−');
  function Summary({
    standalone = false
  }) {
    const {
      useState,
      useEffect
    } = React;
    const [data, D] = useState(null),
      [error, E] = useState(''),
      [agent, A] = useState('*');
    const [range, R] = useState(null),
      [from, F] = useState(''),
      [to, T] = useState(''),
      [retry, B] = useState(0);
    const [busy, setBusy] = useState(false),
      [closeError, setCloseError] = useState('');
    useEffect(() => {
      let active = true,
        running = false,
        dirty = false,
        unsub;
      D(null);
      E('');
      const fb = window.fb,
        read = fb.httpsCallable(fb.functions, 'rkCashierTransfer');
      async function refresh() {
        if (!active || document.hidden) return;
        if (running) {
          dirty = true;
          return;
        }
        running = true;
        try {
          const result = await read({
            op: 'playerSummary',
            ...range
          });
          if (!active) return;
          D(result.data);
          E('');
          if (!unsub && fb.onSnapshot) {
            const query = fb.query(fb.collection(fb.db, 'gameLog'), fb.orderBy('at', 'desc'), fb.limit(1));
            let initialized = false;
            unsub = fb.onSnapshot(query, () => {
              if (initialized) refresh();
              initialized = true;
            }, () => {});
          }
        } catch (e) {
          if (active) {
            D(null);
            E(e.code === 'functions/permission-denied' ? 'הסיכום זמין לבעלי המועדון' : 'טעינת הסיכום נכשלה');
          }
        } finally {
          running = false;
          if (dirty && active) {
            dirty = false;
            refresh();
          }
        }
      }
      refresh();
      const timer = setInterval(refresh, 60000);
      window.addEventListener('focus', refresh);
      document.addEventListener('visibilitychange', refresh);
      return () => {
        active = false;
        unsub?.();
        clearInterval(timer);
        window.removeEventListener('focus', refresh);
        document.removeEventListener('visibilitychange', refresh);
      };
    }, [range, retry]);
    async function closeCycle() {
      if (busy || range || !data || !window.confirm('לסגור את מחזור ' + data.number + ' לכל המועדון? הסיכום והרייק יישמרו. כל יתרות השחקנים יוחזרו לקופה. במחזור החדש כל השחקנים יתחילו עם 0 צ׳יפים ובקופת בעל הקלאב יהיו בדיוק 10,000,000 צ׳יפים.')) return;
      setBusy(true);
      setCloseError('');
      try {
        await window.fb.httpsCallable(window.fb.functions, 'rkCashierTransfer')({
          op: 'closePlayerCycleWithReset',
          number: data.number
        });
        B(n => n + 1);
      } catch (e) {
        setCloseError(e.message || 'סגירת המחזור נכשלה');
      } finally {
        setBusy(false);
      }
    }
    const rows = (data?.rows || []).filter(r => agent === '*' || r.agent === agent);
    const net = rows.reduce((s, r) => s + r.net, 0),
      fee = rows.some(r => r.rake === null) ? null : rows.reduce((s, r) => s + r.rake, 0);
    return React.createElement("section", {
      className: "rk-summary",
      dir: "rtl"
    }, React.createElement("div", {
      className: "rk-summary-tools"
    }, standalone && React.createElement("a", {
      href: "/"
    }, "\u05D7\u05D6\u05E8\u05D4 \u05DC\u05DC\u05D5\u05D1\u05D9"), React.createElement("label", null, "\u05DE\u05D7\u05D6\u05D5\u05E8 ", React.createElement("select", {
      value: range?.cycle || (range ? 'dates' : 'current'),
      onChange: e => {
        R(e.target.value === 'current' ? null : {
          cycle: Number(e.target.value)
        });
        F('');
        T('');
      }
    }, React.createElement("option", {
      value: "current"
    }, "\u05D4\u05DE\u05D7\u05D6\u05D5\u05E8 \u05D4\u05E4\u05EA\u05D5\u05D7"), range && !range.cycle && React.createElement("option", {
      value: "dates"
    }, "\u05D8\u05D5\u05D5\u05D7 \u05EA\u05D0\u05E8\u05D9\u05DB\u05D9\u05DD"), (data?.periods || []).map(p => React.createElement("option", {
      key: p.number,
      value: p.number
    }, "\u05DE\u05D7\u05D6\u05D5\u05E8 ", p.number, " \xB7 ", date(p.start), "\u2013", date(p.end - 1))))), !range && data?.number && React.createElement("button", {
      type: "button",
      disabled: busy,
      onClick: closeCycle
    }, "\u05E1\u05D2\u05D9\u05E8\u05EA \u05DE\u05D7\u05D6\u05D5\u05E8 ", data.number), React.createElement("label", null, "\u05E1\u05D5\u05DB\u05DF ", React.createElement("select", {
      value: agent,
      onChange: e => A(e.target.value)
    }, React.createElement("option", {
      value: "*"
    }, "\u05DB\u05DC \u05D4\u05E9\u05D7\u05E7\u05E0\u05D9\u05DD"), React.createElement("option", {
      value: ""
    }, "\u05DC\u05DC\u05D0 \u05E1\u05D5\u05DB\u05DF"), data?.agents.map(a => React.createElement("option", {
      key: a.uid,
      value: a.uid
    }, a.name)))), React.createElement("form", {
      onSubmit: e => {
        e.preventDefault();
        R({
          from,
          to
        });
      }
    }, React.createElement("label", null, "\u05DE\u05EA\u05D0\u05E8\u05D9\u05DA ", React.createElement("input", {
      type: "date",
      required: true,
      value: from,
      max: to || undefined,
      onChange: e => F(e.target.value)
    })), React.createElement("label", null, "\u05E2\u05D3 \u05EA\u05D0\u05E8\u05D9\u05DA ", React.createElement("input", {
      type: "date",
      required: true,
      min: from || undefined,
      value: to,
      onChange: e => T(e.target.value)
    })), React.createElement("button", null, "\u05D4\u05E6\u05D2"), range && React.createElement("button", {
      type: "button",
      onClick: () => {
        R(null);
        F('');
        T('');
      }
    }, "\u05DE\u05D7\u05D6\u05D5\u05E8 \u05E0\u05D5\u05DB\u05D7\u05D9"))), error ? React.createElement("p", {
      role: "alert"
    }, error, " ", React.createElement("button", {
      onClick: () => B(n => n + 1)
    }, "\u05E0\u05E1\u05D4 \u05E9\u05D5\u05D1")) : !data ? React.createElement("p", {
      role: "status"
    }, "\u05D8\u05D5\u05E2\u05DF \u05E1\u05D9\u05DB\u05D5\u05DD\u2026") : React.createElement(React.Fragment, null, React.createElement("div", {
      className: "rk-summary-sheet"
    }, React.createElement("div", {
      className: "rk-summary-title"
    }, React.createElement("h2", null, "\u05D4\u05EA\u05D7\u05E9\u05D1\u05E0\u05D5\u05EA \u05E9\u05D7\u05E7\u05E0\u05D9\u05DD"), React.createElement("span", {
      dir: "ltr"
    }, date(data.start), "\u2013", date(data.end - 1))), React.createElement("div", {
      className: "rk-summary-scroll",
      tabIndex: "0",
      "aria-label": "\u05D8\u05D1\u05DC\u05EA \u05D4\u05EA\u05D7\u05E9\u05D1\u05E0\u05D5\u05EA \u05E9\u05D7\u05E7\u05E0\u05D9\u05DD"
    }, React.createElement("table", null, React.createElement("colgroup", null, [18, 12, 12, 14, 14, 16, 14].map((v, i) => React.createElement("col", {
      key: i,
      style: {
        width: v + '%'
      }
    }))), React.createElement("thead", null, React.createElement("tr", null, heading.map((parts, i) => React.createElement("th", {
      scope: "col",
      key: i,
      "aria-label": columns[i]
    }, parts.map(p => React.createElement("span", {
      key: p
    }, p)))))), React.createElement("tbody", null, rows.map(r => React.createElement("tr", {
      key: r.uid
    }, React.createElement("th", {
      scope: "row"
    }, r.name), [r.wins, r.losses, amount(r.won), amount(r.lost), amount(r.net), amount(r.rake)].map((v, i) => React.createElement("td", {
      key: i
    }, React.createElement("bdi", {
      dir: "ltr"
    }, v)))))), React.createElement("tfoot", null, React.createElement("tr", null, React.createElement("th", {
      scope: "row"
    }, "\u05E1\u05D4\u05F4\u05DB"), React.createElement("td", {
      colSpan: 4
    }), React.createElement("td", null, React.createElement("bdi", {
      dir: "ltr"
    }, amount(net))), React.createElement("td", null, React.createElement("bdi", {
      dir: "ltr"
    }, amount(fee)))))))), closeError && React.createElement("p", {
      role: "alert"
    }, closeError), !rows.length && React.createElement("p", {
      role: "status"
    }, "\u05D0\u05D9\u05DF \u05EA\u05D5\u05E6\u05D0\u05D5\u05EA \u05D1\u05D8\u05D5\u05D5\u05D7 \u05D5\u05D1\u05E9\u05D9\u05D5\u05DA \u05E9\u05E0\u05D1\u05D7\u05E8\u05D5."), fee === null && React.createElement("p", null, "\u2014 \u05DE\u05E6\u05D9\u05D9\u05DF \u05E9\u05D7\u05E1\u05E8\u05D4 \u05D0\u05E1\u05DE\u05DB\u05EA\u05D4 \u05DC\u05E8\u05D9\u05D9\u05E7 \u05D0\u05D9\u05E9\u05D9 \u05D1\u05EA\u05E7\u05D5\u05E4\u05D4 \u05E9\u05E0\u05D1\u05D7\u05E8\u05D4.")));
  }
  window.RkPlayerSummary = Summary;
})();
