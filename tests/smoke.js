// Αυτόματος έλεγχος Quizball: τρέχει σε κάθε αλλαγή (GitHub Actions) και αποτυγχάνει αν κάτι χάλασε.
// Τοπικά: python3 -m http.server 8765 & node tests/smoke.js
const { chromium } = require('playwright');
const URL = process.env.QB_URL || 'http://127.0.0.1:8765/index.html';
const problems = [];
const fail = (where, msg) => problems.push(`✗ ${where}: ${msg}`);

(async () => {
  const browser = await chromium.launch();

  // ---------- 1. Δεδομένα ερωτήσεων ----------
  {
    const ctx = await browser.newContext({ serviceWorkers: 'block' });
    const p = await ctx.newPage();
    const errs = []; p.on('pageerror', e => errs.push(e.message));
    await p.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, r => r.abort());
    await p.addInitScript(() => { localStorage.setItem('quizball_howto_seen_v1', '1'); });
    await p.goto(URL); await p.waitForTimeout(1200);
    errs.forEach(e => fail('φόρτωση σελίδας', e));
    const data = await p.evaluate(() => {
      const out = [];
      const add = (q, m) => out.push(`[${q.cat}] ${String(q.q || q.title || '').slice(0, 60)} → ${m}`);
      const seen = {};
      ALL_QUESTIONS.forEach(q => {
        if (!catConfig[q.cat]) add(q, 'άγνωστη κατηγορία');
        if (![1, 2, 3].includes(q.p)) add(q, `μη έγκυροι πόντοι ${q.p}`);
        if (q.type === 'mcq' || q.type === 'logo' && q.options) {
          if (!Array.isArray(q.options) || q.options.length !== 4) add(q, 'δεν έχει 4 επιλογές');
          else {
            if (q.options[q.correctIdx] !== q.a) add(q, `η σωστή επιλογή (${q.options[q.correctIdx]}) ≠ απάντηση (${q.a})`);
            if (new Set(q.options).size !== 4) add(q, 'διπλή επιλογή');
          }
        }
        if (q.type === 'top5') {
          if (!Array.isArray(q.top5) || q.top5.length !== 5) add(q, 'το Top 5 δεν έχει 5 θέσεις');
          else q.top5.forEach(x => { if (!/\(.*\d.*\)\s*$/.test(x)) add(q, `θέση χωρίς νούμερο: ${x}`); });
        }
        if (q.type === 'pitch') {
          const all = ['gk', 'def', 'mid', 'fwd'].flatMap(k => q.lineup && q.lineup[k] || []);
          if (all.length !== 11) add(q, `ενδεκάδα με ${all.length} παίκτες`);
          if (all.filter(x => x === '?').length !== 1) add(q, 'χρειάζεται ακριβώς ένα «?»');
          if (all.includes(q.a)) add(q, 'η απάντηση φαίνεται ήδη στο γήπεδο');
          if (q.fake && all.includes(q.fake)) add(q, 'η ψεύτικη επιλογή είναι στην ενδεκάδα');
        }
        if (q.type === 'transfer' && q.cat === 'Retro Transfer' && (!q.transfers || q.transfers.length !== 2)) add(q, 'το Retro θέλει ακριβώς 2 σταθμούς');
        if (q.type !== 'top5' && q.type !== 'score' && !String(q.a || '').trim()) add(q, 'κενή απάντηση');
        const k = q.cat + '|' + (q.q || '') + '|' + (q.title || '') + '|' + (q.a || '');
        if (seen[k]) add(q, 'διπλότυπη ερώτηση'); seen[k] = 1;
      });
      return { count: ALL_QUESTIONS.length, out };
    });
    data.out.forEach(m => fail('δεδομένα', m));
    console.log(`Ερωτήσεις: ${data.count}`);
    await ctx.close();
  }

  // ---------- 2. Παίζουμε κάθε ερώτηση σε μέγεθος κινητού ----------
  for (const vp of [{ name: 'iPhone', width: 393, height: 852 }, { name: 'iPhone SE', width: 375, height: 667 }]) {
    const ctx = await browser.newContext({ viewport: vp, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
    const p = await ctx.newPage();
    const errs = []; p.on('pageerror', e => errs.push(e.message));
    await p.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, r => r.abort());
    await p.addInitScript(() => { localStorage.setItem('quizball_howto_seen_v1', '1'); localStorage.setItem('quizball_ll_seen_v1', JSON.stringify({ fifty: 1, x2: 1, var: 1, steal: 1 })); });
    await p.goto(URL); await p.waitForTimeout(1200);
    // Πλήρης ροή: ρύθμιση → κέρμα → board
    await p.evaluate(() => openSetup()); await p.evaluate(() => start1v1()); await p.waitForTimeout(2800);
    await p.evaluate(() => { selectAdvantage('play_first'); const bs = document.querySelectorAll('.opt-cat-btn'); bs[0].click(); bs[1].click(); finalizeSetupAndStart(); });
    await p.waitForTimeout(4000);
    const n = await p.evaluate(() => ALL_QUESTIONS.length);
    const bad = await p.evaluate(async (n) => {
      const out = [];
      const W = innerWidth;
      const sleep = ms => new Promise(r => setTimeout(r, ms));
      for (let i = 0; i < n; i++) {
        const q = ALL_QUESTIONS[i]; const id = 100000 + i;
        try {
          activeDb.push({ ...q, id, played: false });
          document.getElementById('board-screen').style.display = 'none';
          openQuestion(id, catConfig[q.cat]);
          await sleep(5);
          // Τίποτα δεν βγαίνει έξω από την οθόνη στο πλάτος
          const card = document.querySelector('#question-screen .question-card');
          card.querySelectorAll('*').forEach(el => {
            if (!el.offsetParent) return;
            const r = el.getBoundingClientRect();
            if (r.width && (r.right > W + 2 || r.left < -2) && !el.closest('.cc-crest,.rt-club,#top5-container')) out.push(`ερώτηση ${i} [${q.cat}]: στοιχείο εκτός οθόνης (${el.id || el.className})`);
          });
          // Τίποτα δεν «κόβεται» κάθετα: ό,τι δεν χωράει πρέπει να φαίνεται με scroll
          document.querySelectorAll('.q-scroll-area > *').forEach(el => {
            if (!el.offsetParent || getComputedStyle(el).overflowY !== 'hidden') return;
            if (el.scrollHeight > el.clientHeight + 4) out.push(`ερώτηση ${i} [${q.cat}]: κομμένο περιεχόμενο (${el.id || el.className})`);
          });
          const btn = document.getElementById('btn-show');
          if (btn && btn.offsetParent) btn.click();
          resolveTurn('skip');
        } catch (e) { out.push(`ερώτηση ${i} [${q.cat}]: ${e.message}`); }
      }
      return [...new Set(out)].slice(0, 30);
    }, n);
    bad.forEach(m => fail(vp.name, m));
    errs.forEach(e => fail(vp.name, `σφάλμα JavaScript: ${e}`));
    console.log(`${vp.name}: πέρασαν ${n} ερωτήσεις`);
    await ctx.close();
  }

  // ---------- 3. Καμία επανάληψη σε 20 συνεχόμενους αγώνες ----------
  {
    const ctx = await browser.newContext({ serviceWorkers: 'block' });
    const p = await ctx.newPage();
    await p.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, r => r.abort());
    await p.goto(URL); await p.waitForTimeout(1000);
    const rep = await p.evaluate(() => {
      const opts = ['Gossip', 'Φανέλα', 'Club Combo', 'Retro Transfer', 'Βρες το Σκορ', 'Nations XI', 'Higher or Lower', 'Ψεύτικη Μεταγραφή'];
      const seen = new Set(); let r = 0;
      for (let g = 0; g < 20; g++) {
        gameMode = '1v1'; selectedOptionals = [opts[(2 * g) % 8], opts[(2 * g + 1) % 8]]; generateGameSession();
        activeDb.forEach(q => { const k = qbKey(q); if (seen.has(k)) r++; seen.add(k); qbMarkSeen(q); });
      }
      return r;
    });
    if (rep) fail('επαναλήψεις', `${rep} ερωτήσεις ξαναβγήκαν μέσα σε 20 αγώνες`);
    else console.log('20 αγώνες: καμία επανάληψη');
    await ctx.close();
  }

  // ---------- 4. Ριμπάουντ-έκπληξη & Joker ----------
  {
    const ctx = await browser.newContext({ viewport: { width: 393, height: 852 }, serviceWorkers: 'block' });
    const p = await ctx.newPage();
    const errs = []; p.on('pageerror', e => errs.push(e.message));
    await p.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, r => r.abort());
    await p.addInitScript(() => { localStorage.setItem('quizball_howto_seen_v1', '1'); localStorage.setItem('quizball_ll_seen_v1', JSON.stringify({ fifty: 1, x2: 1, var: 1, steal: 1, joker: 1 })); });
    await p.goto(URL); await p.waitForTimeout(1000);
    await p.evaluate(() => openSetup()); await p.evaluate(() => start1v1()); await p.waitForTimeout(2800);
    await p.evaluate(() => { selectAdvantage('play_first'); const bs = document.querySelectorAll('.opt-cat-btn'); bs[0].click(); bs[1].click(); finalizeSetupAndStart(); });
    await p.waitForTimeout(4200);
    const r = await p.evaluate(async () => {
      const sleep = ms => new Promise(r => setTimeout(r, ms));
      const open = id => { const q = ALL_QUESTIONS.find(x => x.cat === 'Ιστορία' && x.type === 'mcq' && x.p === 2); activeDb.push({ ...q, id, played: false }); document.getElementById('board-screen').style.display = 'none'; openQuestion(id, catConfig['Ιστορία']); return q; };
      window.__qbForceRebound = true;
      const q = open(4242);
      const owner = currentTurn, rb = owner === 1 ? 2 : 1;
      const before = [team1.score, team2.score];
      document.getElementById('opt-' + ((currentQ.correctIdx + 1) % 4)).click(); await sleep(50);
      const fired = !!document.querySelector('#steal-chip.on');
      const correctHidden = !document.getElementById('opt-' + currentQ.correctIdx).classList.contains('correct-ans');
      document.getElementById('opt-' + currentQ.correctIdx).click(); await sleep(50);
      document.getElementById('btn-next').click(); await sleep(50);
      const gained = (rb === 1 ? team1.score - before[0] : team2.score - before[1]);
      // Δεύτερη φορά για την ίδια ομάδα: δεν ξαναέρχεται
      currentTurn = owner; open(4243);
      document.getElementById('opt-' + ((currentQ.correctIdx + 1) % 4)).click(); await sleep(50);
      const firedAgain = !!document.querySelector('#steal-chip.on');
      resolveTurn('skip'); await sleep(50);
      window.__qbForceRebound = false;
      // Joker: η ερώτηση κλείνει, ±πόντοι, σειρά στον αντίπαλο
      const jt = currentTurn; open(4244);
      const s0 = (jt === 1 ? team1 : team2).score;
      useJoker(jt); await sleep(6600);
      const s1 = (jt === 1 ? team1 : team2).score;
      return { fired, correctHidden, gained, turn: currentTurn, rb, firedAgain, jokerDelta: s1 - s0, jokerTurn: currentTurn, jt, flags: isDouble || isFiftyFifty };
    });
    if (!r.fired) fail('ριμπάουντ', 'δεν εμφανίστηκε το ριμπάουντ μετά το λάθος');
    if (!r.correctHidden) fail('ριμπάουντ', 'φάνηκε η σωστή απάντηση πριν παίξει το ριμπάουντ');
    if (r.gained !== 1) fail('ριμπάουντ', `πήρε ${r.gained} αντί για 1 πόντο`);
    if (r.firedAgain) fail('ριμπάουντ', 'ήρθε δεύτερη φορά για την ίδια ομάδα');
    if (![2, 3, -1, 0].includes(r.jokerDelta)) fail('joker', `μη αναμενόμενη αλλαγή σκορ ${r.jokerDelta}`);
    if (r.jokerTurn === r.jt) fail('joker', 'η σειρά δεν πέρασε στον αντίπαλο');
    if (r.flags) fail('joker', 'έμειναν ενεργά x2/50:50 μετά το Joker');
    errs.forEach(e => fail('ριμπάουντ/joker', `σφάλμα JavaScript: ${e}`));
    if (!problems.some(x => /ριμπάουντ|joker/.test(x))) console.log(`Ριμπάουντ: σωστό · Joker: ${r.jokerDelta > 0 ? '+' : ''}${r.jokerDelta}`);
    await ctx.close();
  }

  await browser.close();
  if (problems.length) { console.log(`\n${problems.length} προβλήματα:\n` + problems.join('\n')); process.exit(1); }
  console.log('\n✓ Όλα εντάξει');
})().catch(e => { console.error(e); process.exit(1); });
