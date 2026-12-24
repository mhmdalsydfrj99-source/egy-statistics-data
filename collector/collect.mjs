// egy Statistics — daily snapshot collector
// Free stack: GitHub Actions (scheduler) + a public repo (store). No payment method needed.
import fs from 'node:fs';
import path from 'node:path';

const BASE = 'https://api2.warera.io/trpc/';
const OUT = path.resolve(process.argv[2] || './history');
const TARGETS = ['egypt', 'nepal', 'mauritania', 'benin', 'south-sudan'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let last = 0;
async function api(ep, input = {}) {
  const url = BASE + ep + '?input=' + encodeURIComponent(JSON.stringify(input));
  for (let i = 0; i < 6; i++) {
    const wait = 700 - (Date.now() - last);
    if (wait > 0) await sleep(wait);
    last = Date.now();
    const res = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0 egy-statistics-collector' } });
    if (res.status === 429) { await sleep(15000); continue; }
    if (!res.ok) throw new Error(ep + ' ' + res.status);
    const j = await res.json();
    if (j.error) throw new Error(ep + ': ' + (j.error.message || 'error'));
    return j.result.data;
  }
  throw new Error(ep + ' failed');
}

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const rankOf = (obj, key) => (obj && obj[key] ? { value: num(obj[key].value), rank: obj[key].rank ?? null } : { value: 0, rank: null });

async function main() {
  const now = new Date();
  const day = now.toISOString().slice(0, 10);
  console.log('collecting', day);

  // countries
  const all = await api('country.getAllCountries');
  const countries = all.filter((c) => TARGETS.includes(c.name?.toLowerCase().replace(/\s+/g, '-')));
  const countryRows = countries.map((c) => ({
    id: c._id, name: c.name,
    weeklyDamage: rankOf(c.rankings, 'weeklyCountryDamages'),
    totalDamage: rankOf(c.rankings, 'countryDamages'),
    wealth: rankOf(c.rankings, 'countryWealth'),
    activePopulation: rankOf(c.rankings, 'countryActivePopulation'),
    development: rankOf(c.rankings, 'countryDevelopment'),
    perCitizen: rankOf(c.rankings, 'weeklyCountryDamagesPerCitizen'),
    bounty: rankOf(c.rankings, 'countryBounty'),
    population: num(c.currentPopulation),
    treasury: num(c.money),
    unrest: { bar: num(c.unrest?.bar), max: num(c.unrest?.barMax) },
    regions: (c.regions || []).length,
  }));

  // military units of the five countries
  let cursor;
  const mus = [];
  for (let i = 0; i < 60; i++) {
    const d = await api('mu.getManyPaginated', { limit: 100, ...(cursor ? { cursor } : {}) });
    mus.push(...d.items);
    cursor = d.nextCursor;
    if (!cursor || !d.items.length) break;
  }
  const ids = new Set(countryRows.map((c) => c.id));
  const muRows = mus.filter((m) => ids.has(m.country)).map((m) => ({
    id: m._id, name: m.name, country: m.country, members: (m.members || []).length,
    weeklyDamage: rankOf(m.rankings, 'muWeeklyDamages'),
    totalDamage: rankOf(m.rankings, 'muDamages'),
    wealth: rankOf(m.rankings, 'muWealth'),
    bounty: rankOf(m.rankings, 'muBounty'),
    terrain: rankOf(m.rankings, 'muTerrain'),
    mercEarnings: rankOf(m.rankings, 'muMercenaryEarnings'),
    reputation: rankOf(m.rankings, 'muReputation'),
    invested: Object.values(m.investedMoneyByUsers || {}).reduce((a, b) => a + num(Number(b)), 0),
  }));

  // players of the five countries (ids first, then one call per player)
  const idsByCountry = [];
  for (const c of countryRows) {
    let cur;
    for (let i = 0; i < 12; i++) {
      const d = await api('user.getUsersByCountry', { countryId: c.id, limit: 100, ...(cur ? { cursor: cur } : {}) });
      const items = d.items || [];
      items.forEach((u) => idsByCountry.push({ id: u._id, country: c.id }));
      cur = d.nextCursor;
      if (!cur || !items.length) break;
    }
  }
  const budget = Number(process.env.USER_BUDGET || 0);
  const done = new Set();
  const prevFile = path.join(OUT, `${day}.json`);
  if (budget && fs.existsSync(prevFile)) {
    try { JSON.parse(fs.readFileSync(prevFile, 'utf8')).players.forEach((p) => done.add(p.id)); } catch {}
  }
  const playerRows = [];
  const todo = idsByCountry.filter((p) => !done.has(p.id));
  for (const p of (budget ? todo.slice(0, budget) : todo)) {
    try {
      const u = await api('user.getUserById', { userId: p.id });
      const rk = u.rankings || {};
      const st = u.stats || {};
      playerRows.push({
        id: p.id, name: u.username || null, country: p.country, mu: u.mu || null,
        level: num(u.leveling?.level),
        weeklyDamage: rankOf(rk, 'weeklyUserDamages'),
        totalDamage: { value: num(st.damagesCount), rank: rk.userDamages?.rank ?? null },
        wealth: { value: num(st.wealth?.total), rank: rk.userWealth?.rank ?? null },
        bounty: rankOf(rk, 'userBounty'),
        lastWork: u.dates?.lastWorkAt || null,
        active: u.isActive === true,
      });
    } catch (e) {
      playerRows.push({ id: p.id, country: p.country, error: String(e.message || e).slice(0, 80) });
    }
  }

  // mercenary contract auctions (recorded even when empty)
  let contracts = { items: [], note: 'endpoint returned nothing' };
  try {
    const c = await api('mercenaryContractAuction.getPaginatedAuctions', { limit: 50, status: 'active' });
    contracts = { items: c.items || [], count: (c.items || []).length };
  } catch (e) { contracts = { items: [], error: String(e.message || e) }; }

  const snapshot = {
    day, collectedAt: now.toISOString(),
    counts: { countries: countryRows.length, mus: muRows.length, players: playerRows.length, contracts: contracts.count || 0 },
    countries: countryRows, mus: muRows, players: playerRows, contracts,
  };

  fs.mkdirSync(OUT, { recursive: true });
  const prevPath = path.join(OUT, `${day}.json`);
  if (fs.existsSync(prevPath) && process.env.USER_BUDGET) {
    const prev = JSON.parse(fs.readFileSync(prevPath, 'utf8'));
    const have = new Set(prev.players.map((p) => p.id));
    const merged = [...prev.players];
    for (const p of playerRows) if (!have.has(p.id)) merged.push(p);
    snapshot.players = merged;
    snapshot.counts.players = merged.length;
  }
  fs.writeFileSync(prevPath, JSON.stringify(snapshot));

  // index of stored days (small file the site reads)
  const days = fs.readdirSync(OUT).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort();
  const index = days.map((f) => {
    const s = JSON.parse(fs.readFileSync(path.join(OUT, f), 'utf8'));
    const sum = (arr, k) => arr.reduce((a, x) => a + num(x[k]?.value ?? x[k]), 0);
    return {
      day: s.day,
      weeklyDamage: sum(s.countries, 'weeklyDamage'),
      totalDamage: sum(s.countries, 'totalDamage'),
      citizens: sum(s.countries, 'population'),
      mus: s.counts.mus, players: s.counts.players,
      byCountry: s.countries.map((c) => ({ name: c.name, weeklyDamage: c.weeklyDamage.value, totalDamage: c.totalDamage.value })),
    };
  });
  fs.writeFileSync(path.join(OUT, 'index.json'), JSON.stringify({ updatedAt: now.toISOString(), days: index.length, entries: index }, null, 0));
  console.log('wrote', day, JSON.stringify(snapshot.counts), 'days stored:', days.length);
}

main().catch((e) => { console.error('collector failed:', e); process.exit(1); });
