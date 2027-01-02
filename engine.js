/* Registre CN Navàs 9 · motor de càlcul (pur: mateixes dades → mateixos temps)
 * Només es guarda l'hora real de cada toc; tot el que es veu es calcula d'aquí. */
(function (root) {
  const MIN_T = { 25: 10000, 50: 22000, 100: 50000, 200: 105000, 400: 220000 };
  const WIN = { 25: 8000, 50: 15000, 100: 30000 };
  const minT = m => MIN_T[m] || m * 500;
  const depWin = m => Math.min(WIN[m] || Math.max(8000, m * 300), minT(m) * 0.8);
  const depWinX = m => Math.min(10000, depWin(m));   // una sortida tardana és de pocs segons; més enllà és un parcial

  /** desfasament (ms) del nedador k a la repetició i */
  function offAt(b, k, i) {
    const l = (b.offs && b.offs[k]) || [];
    let v = 0;
    l.forEach(e => { if (e.from <= i) v = e.ms; });
    return v;
  }
  /** inici comú de la repetició i (sense desfasament), o null si encara no existeix */
  function repStart(b, i) {
    if (!b.starts || !b.starts.length) return null;
    if (b.mode === 'cicle') return b.starts[0] + i * b.iv;
    if (b.mode === 'manual') return b.starts[i] != null ? b.starts[i] : null;
    return i === 0 ? b.starts[0] : null; // continu i descans
  }
  /** sortida j-èsima del crono c ('A' = el del bloc, 'B' = b.crB) */
  function sched(b, c, j) {
    const C = c === 'B' ? b.crB : b;
    if (!C || !C.starts || !C.starts.length || j < 0) return null;
    if (b.mode === 'cicle') return C.starts[0] + j * C.iv;
    if (b.mode === 'manual') return C.starts[j] != null ? C.starts[j] : null;
    return j === 0 ? C.starts[0] : null;
  }
  /** canvis de crono del nedador: [{from: rep, c: 'A'|'B', j0: índex de sortida del crono}] */
  function segAt(b, k, i) {
    const l = (b.grp && b.grp[k]) || [];
    let e = null; l.forEach(x => { if (x.from <= i) e = x; });
    return e;
  }
  /** inici previst (sense desfasament) de la repetició i del nedador k, tenint en compte el crono B */
  function planBase(b, k, i) {
    const e = segAt(b, k, i);
    if (!e) return repStart(b, i);
    return sched(b, e.c, (e.j0 || 0) + i - e.from);
  }
  const cronoAt = (b, k, i) => { const e = segAt(b, k, i); return e ? e.c : 'A'; };
  const nOf = b => b.mode === 'continu' ? 1 : Math.max(1, b.n | 0);
  const qOf = b => (b.parc > 0 && b.m > b.parc) ? Math.round(b.m / b.parc) : 1;

  /**
   * Repeticions d'un nedador en un bloc.
   * taps: [{ts}] d'aquest nedador i bloc, no anul·lats. opts: {det: doble toc, now}
   */
  /** sense parcials configurats («només arribada»), un toc massa d'hora per ser arribada és un parcial */
  const autoP = b => !(b.parc > 0) && b.m >= 50;
  function repDone(b, r, q) {
    if (!r.taps.length) return false;
    if (!autoP(b)) return r.taps.length >= q;
    const d = r.depT != null ? r.depT : r.plan;
    return d == null || r.taps[r.taps.length - 1] - d >= minT(b.m);
  }
  function swimmer(b, k, taps, opts) {
    opts = opts || {};
    const now = opts.now || Date.now(), det = !!opts.det;
    const n = nOf(b), q = qOf(b), m = b.m;
    const ts = taps.map(t => t.ts).sort((a, c) => a - c);
    const reps = [];
    for (let i = 0; i < n; i++) reps.push({ i: i, plan: null, depT: null, taps: [], skip: false });
    if (!b.starts || !b.starts.length) return finish(b, k, reps, q, now);

    if (b.mode === 'descans') {
      let i = 0;
      reps[0].plan = b.starts[0] + offAt(b, k, 0);
      ts.forEach(t => {
        if (i >= n) { reps[n - 1].taps.push(t); return; }
        const r = reps[i];
        if (det && r.depT == null && !r.taps.length) { r.depT = t; return; }
        r.taps.push(t);
        if (repDone(b, r, q)) { i++; if (i < n) reps[i].plan = t + (b.rest || 0); }
      });
      return finish(b, k, reps, q, now);
    }

    for (let i = 0; i < n; i++) { const s = planBase(b, k, i); reps[i].plan = s == null ? null : s + offAt(b, k, i); }
    ts.forEach(t => {
      let cand = 0;
      for (let i = 0; i < n; i++) if (reps[i].plan != null && reps[i].plan - 3000 <= t) cand = i;
      let r = reps[cand];
      // arribada tardana: cau poc després de la sortida següent i l'anterior encara no té arribada
      if (cand > 0 && !r.taps.length && r.depT == null) {
        const p = reps[cand - 1];
        if (!repDone(b, p, q) && !p.skip && (t - r.plan) < minT(m) &&
            (p.taps.length > 0 || p.depT != null || (t - p.plan) >= minT(m))) {
          p.taps.push(t);
          if (b.mode === 'cicle' && repDone(b, p, q) && t > r.plan) r.skip = true; // ha arribat després de la seva sortida: descansa fins a la següent
          return;
        }
      }
      // ha arribat tard i descansava: el toc següent és la seva sortida real (doble toc), si la sortida següent encara no ha arribat
      if (r.skip && !r.taps.length && r.depT == null && (cand + 1 >= n || reps[cand + 1].plan == null || t < reps[cand + 1].plan - 3000)) {
        const p = reps[cand - 1], la = p && p.taps.length ? p.taps[p.taps.length - 1] : 0;
        if (t - la > 1500) { r.skip = false; r.depT = t; r.lateDep = true; return; }
      }
      if (r.skip && cand + 1 < n && reps[cand + 1].plan != null) r = reps[cand + 1];
      if (!r.taps.length && r.depT == null && r.plan != null) {
        const dt = t - r.plan;
        if (det || (b.dtap && dt > -3000 && dt < depWinX(m))) { r.depT = t; r.depTap = true; return; }
      }
      r.taps.push(t);
    });
    return finish(b, k, reps, q, now);
  }

  function finish(b, k, reps, q, now) {
    const man = (b.man && b.man[k]) || {};
    const ns = (b.nosurt && b.nosurt[k]) || {};
    const retFrom = b.ret && b.ret[k] != null ? b.ret[k] : null;
    let prevArr = null, arrivals = 0;
    const n = reps.length;
    reps.forEach((r, i) => {
      const pm0 = typeof man[i] === 'string' && /^p\d+$/.test(man[i]);
      if (pm0 && r.depTap && r.depT != null) { r.taps.unshift(r.depT); r.depT = null; r.depTap = false; }   // el toc pres com a sortida era un parcial
      r.dep = r.depT != null ? r.depT : r.plan;
      const nextStarted = i + 1 < n && reps[i + 1].plan != null && now >= reps[i + 1].plan;
      const done = repDone(b, r, q);
      r.closed = b.fi != null || nextStarted || done;
      let arr = null, parc = [];
      // correcció a la revisió: «els tocs són parcials de X m» (man = 'p25', 'p50'…)
      const pm = typeof man[i] === 'string' && /^p\d+$/.test(man[i]) ? +man[i].slice(1) : 0;
      r.parcDist = pm || null;
      if (r.taps.length) {
        if (pm) { const ia = Math.round(b.m / pm) - 1; if (r.taps.length > ia && ia >= 0) { arr = r.taps[ia]; parc = r.taps.slice(0, ia); } else parc = r.taps.slice(); }
        else if (done || r.closed) { arr = r.taps[r.taps.length - 1]; parc = r.taps.slice(0, -1); }
        else parc = r.taps.slice();
      }
      r.arr = arr;
      r.parcs = parc.map((t, j) => ({ acc: t - r.dep, dif: t - (j ? parc[j - 1] : r.dep) }));
      r.t = arr != null && r.dep != null ? arr - r.dep : null;
      r.des = (prevArr != null && r.dep != null && r.dep > prevArr) ? r.dep - prevArr : null;
      r.extra = autoP(b) ? ((arr != null && parc.length && arr - parc[parc.length - 1] < 2000) ? 1 : 0) : Math.max(0, r.taps.length - q);
      if (retFrom != null && i >= retFrom && !r.taps.length) r.estat = 'ret';
      else if ((ns[i] || man[i] === 'no' || r.skip) && !r.taps.length) r.estat = 'nosurt';
      else if (r.t != null) {
        if (man[i] === 'del') { r.estat = 'sense'; r.t = null; }
        else r.estat = (man[i] === 'ok' || pm) ? 'ok' : ((r.t < minT(b.m) || r.extra > 0) ? 'dubtos' : 'ok');
      }
      else if (r.closed && r.plan != null) r.estat = (man[i] === 'ned' || pm) ? 'ned' : 'sense';
      else r.estat = 'pend';
      if (r.estat === 'ok' || r.estat === 'dubtos') arrivals++;
      if (arr != null) prevArr = arr;
    });
    return { k: k, reps: reps, q: q, arrivals: arrivals };
  }

  /** estat en directe d'una casella: idle · run · wait (cd: compte enrere) · stop · off */
  function live(b, res, now, stopped) {
    if (stopped) return { kind: 'off' };
    if (!b.starts || !b.starts.length) return { kind: 'idle' };
    if (b.fi != null) return { kind: 'stop' };
    const reps = res.reps, n = reps.length;
    let j = -1, last = -1;
    for (let i = 0; i < n; i++) {
      const r = reps[i];
      if (r.plan == null) break;
      last = i;
      if (r.estat === 'ret') return { kind: 'off' };
      if (r.estat === 'nosurt' || r.estat === 'sense' || r.estat === 'ned') continue;
      if (r.arr == null) { j = i; break; }
    }
    if (j < 0) {
      if (last === n - 1) return { kind: 'stop' };
      const nx = last + 1 < n ? reps[last + 1] : null;
      if (nx && nx.plan != null && nx.plan > now) return { kind: 'wait', ms: nx.plan - now, cd: true };
      const la = last >= 0 ? reps[last].arr : null;
      return { kind: 'wait', ms: la != null ? now - la : 0, cd: false };
    }
    const r = reps[j];
    if (r.dep != null && now < r.dep) return { kind: 'wait', ms: r.dep - now, cd: true };
    return { kind: 'run', ms: now - r.dep, rep: j, parc: r.parcs.length };
  }

  const E = { swimmer: swimmer, live: live, offAt: offAt, repStart: repStart, planBase: planBase, sched: sched, cronoAt: cronoAt, segAt: segAt, qOf: qOf, nOf: nOf, minT: minT, depWin: depWin };
  if (typeof module !== 'undefined') module.exports = E; else root.E9 = E;
})(this);
