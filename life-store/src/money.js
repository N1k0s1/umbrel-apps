const bad = (message, status = 400) => Object.assign(new Error(message), { status });
const round = (n) => Math.round((Number(n) || 0) * 100) / 100;
const KINDS = ['stocks', 'savings', 'everyday', 'wallets', 'owed'];
/** "gifts" and "Gifts" are one category. */
const tidy = (v) => { const s = String(v ?? '').trim().slice(0, 40); if (!s) throw bad('Choose a category.'); return s[0].toUpperCase() + s.slice(1); };

/**
 * Where the money went. Payments are collected and never changed. What the owner decides sits beside them:
 * mine.tx_edits for one payment, mine.tx_rules for a shop from now on, mine.budgets, and mine.accounts for what an account is and whether it counts.
 * life.spending puts them together, so the page and an assistant see the same numbers. Nothing here can move money.
 */
export function makeMoney(db, edits) {
  const currencyOf = async () => (await db.q("SELECT value FROM core.settings WHERE key = 'currency'"))[0]?.value || 'NZD';

  async function month({ month: want, now = new Date() } = {}) {
    if (want && !/^\d{4}-(0[1-9]|1[0-2])$/.test(want)) throw bad('Choose a month.');
    const currency = await currencyOf(), [{ today }] = await db.q('SELECT life.local_day($1)::text AS today', [now]), at = want || today.slice(0, 7), last = new Date(Date.UTC(+at.slice(0, 4), +at.slice(5) - 2, 1)).toISOString().slice(0, 7), sofar = at === today.slice(0, 7) ? +today.slice(8) : 31;
    const [tx, months, budgets, accounts, [before], [upto], history] = await Promise.all([
      db.q(`SELECT raw_id AS ref, at, day::text AS day, amount, currency, who, category, filed, left_out, is_transfer, account FROM life.spending WHERE month = $1 ORDER BY at DESC, raw_id DESC`, [at]),
      db.q(`SELECT to_char(m, 'YYYY-MM') AS month, coalesce((SELECT -sum(amount) FROM life.spending s WHERE s.month = to_char(m, 'YYYY-MM') AND s.counts AND s.currency = $2 AND NOT s.income), 0) AS spent FROM generate_series(date_trunc('month', $1::date) - interval '11 months', date_trunc('month', $1::date), '1 month') m ORDER BY 1`, [today, currency]),
      db.q('SELECT category, amount FROM mine.budgets WHERE deleted_at IS NULL'),
db.q(`SELECT a.account_id AS id, a.name, a.institution, a.kind, a.balance, a.currency, a.updated_at, NOT a.left_out AS counted, (SELECT b.balance FROM life.balance_days b WHERE b.account_id = a.account_id AND b.day <= $1::date - 30 ORDER BY b.day DESC LIMIT 1) AS month_ago, CASE WHEN a.kind = 'stocks' THEN (SELECT r.payload->'meta' FROM core.raw r JOIN life.money_accounts m ON m.raw_id = r.id WHERE m.account_id = a.account_id LIMIT 1) END AS meta FROM life.accounts a`, [today]),
      db.q('SELECT coalesce(-sum(amount), 0) AS spent FROM life.spending WHERE month = $1 AND counts AND NOT income AND currency = $2 AND extract(day FROM day) <= $3', [last, currency, sofar]),
      db.q('SELECT max(day)::text AS day FROM life.spending WHERE day <= $1::date', [today]),
      db.q('SELECT b.day::text AS day, sum(b.balance) AS total FROM life.balance_days b JOIN life.accounts a USING (account_id) WHERE NOT a.left_out AND b.currency = $1 AND b.day > $2::date - 365 GROUP BY 1 ORDER BY 1', [currency, today]),
    ]);
    const counted = tx.filter((x) => !x.left_out && !x.is_transfer), mine = counted.filter((x) => x.currency === currency), income = (x) => x.category === 'Income', by = new Map(budgets.map((b) => [b.category, { name: b.category, spent: 0, n: 0, budget: b.amount }])), other = new Map();
    for (const x of mine) if (!income(x)) { const c = by.get(x.category) || by.set(x.category, { name: x.category, spent: 0, n: 0, budget: null }).get(x.category); c.spent -= x.amount; c.n++; }
    for (const x of counted) if (x.currency !== currency && x.amount < 0) other.set(x.currency, (other.get(x.currency) || 0) - x.amount);
    return {
      month: at, today, currency, upto: upto?.day || null, spent: round(mine.filter((x) => !income(x)).reduce((n, x) => n - x.amount, 0)), earned: round(mine.filter(income).reduce((n, x) => n + x.amount, 0)), before: round(before.spent),
      categories: [...by.values()].map((c) => ({ ...c, spent: round(c.spent) })).sort((a, b) => b.spent - a.spent || (a.name < b.name ? -1 : 1)), months: months.map((m) => ({ ...m, spent: round(m.spent) })), other: [...other].map(([c, spent]) => ({ currency: c, spent: round(spent) })),
      accounts: accounts.sort((a, b) => b.counted - a.counted || b.balance - a.balance), total: round(accounts.filter((a) => a.counted && a.currency === currency).reduce((n, a) => n + Number(a.balance || 0), 0)), history, tx,
      names: (await db.q("SELECT category FROM life.spending WHERE category <> 'Income' GROUP BY 1 UNION SELECT category FROM mine.budgets WHERE deleted_at IS NULL ORDER BY 1")).map((r) => r.category),
    };
  }

  const find = async (ref) => { const [x] = await db.q('SELECT raw_id, who, shop, category FROM life.spending WHERE raw_id = $1', [ref]); if (!x) throw bad('That payment is no longer there.', 404); return x; };
  const editOf = (w, ref) => w.q('SELECT id FROM mine.tx_edits WHERE raw_id = $1 AND deleted_at IS NULL', [ref]).then((r) => r[0]);

  /** Files one payment, or with always, everything from that shop. A payment filed by itself keeps its own place. */
  async function file({ ref, category, always }) {
    const x = await find(ref), to = tidy(category);
    return edits.edit(`Filed ${x.who} under ${to}`, async (w) => {
      const have = await editOf(w, ref);
      if (!always) return have ? w.update('tx_edits', have.id, { category: to }) : w.insert('tx_edits', { raw_id: ref, category: to, left_out: false });
      if (have) await w.update('tx_edits', have.id, { category: null });
      const [rule] = await w.q('SELECT id FROM mine.tx_rules WHERE shop = $1 AND deleted_at IS NULL', [x.shop]);
      return rule ? w.update('tx_rules', rule.id, { category: to }) : w.insert('tx_rules', { shop: x.shop, category: to });
    });
  }
  async function leaveOut({ ref, on }) {
    const x = await find(ref);
    return edits.edit(on ? `Left out ${x.who}` : `Counted ${x.who} again`, async (w) => { const have = await editOf(w, ref); return have ? w.update('tx_edits', have.id, { left_out: !!on }) : w.insert('tx_edits', { raw_id: ref, left_out: !!on }); });
  }
  async function budget({ category, amount }) {
    const name = tidy(category), n = amount === null || amount === '' ? null : Number(amount); if (n !== null && !(n > 0 && n < 1e9)) throw bad('That amount could not be read.');
    return edits.edit(n === null ? `Removed the budget for ${name}` : `Set the budget for ${name}`, async (w) => {
      const [have] = await w.q('SELECT id FROM mine.budgets WHERE category = $1 AND deleted_at IS NULL', [name]);
      if (n === null) { if (!have) throw bad('There is no budget for that.', 404); return w.remove('budgets', have.id); }
      return have ? w.update('budgets', have.id, { amount: n }) : w.insert('budgets', { category: name, amount: n });
    });
  }
  /** on: whether it counts. kind: stocks, savings, everyday, wallets or owed. Either can be left out of the call. */
  async function account({ account: id, on, kind }) {
    const [a] = await db.q('SELECT name, left_out, kind FROM life.accounts WHERE account_id = $1', [String(id)]); if (!a) throw bad('No such account.', 404);
    if (kind !== undefined && !KINDS.includes(kind)) throw bad('Choose what kind of account it is.');
    const values = { ...(typeof on === 'boolean' && on === a.left_out && { left_out: !on }), ...(kind && kind !== a.kind && { kind }) }; if (!Object.keys(values).length) throw bad('Nothing to change.');
    return edits.edit('kind' in values ? `Moved ${a.name} to ${kind}` : on ? `Counted ${a.name}` : `Left out ${a.name}`, async (w) => { const [have] = await w.q('SELECT id FROM mine.accounts WHERE account_id = $1 AND deleted_at IS NULL', [String(id)]); return have ? w.update('accounts', have.id, values) : w.insert('accounts', { account_id: String(id), left_out: false, ...values }); });
  }
  /** Keeps today's balances. The last one seen each day wins. */
  const keep = () => db.q(`INSERT INTO life.balance_days (day, account_id, balance, currency) SELECT life.local_day(now()), account_id, balance, currency FROM life.accounts WHERE balance IS NOT NULL ON CONFLICT (day, account_id) DO UPDATE SET balance = EXCLUDED.balance`);

  return { month, keep, file, leaveOut, budget, account };
}
