// Member dashboard math and lessons. No network, no DOM: dashboard.html calls these.
// Uses the same income gap method as the Income Gap Check calculator.
(function (root) {
  'use strict';
  var num = function (v, d) { v = parseFloat(v); return isFinite(v) ? v : (d || 0); };
  var clamp = function (v, a, b) { return Math.min(b, Math.max(a, v)); };

  // Social Security adjustment for claim age, full retirement age 67 (same as the calculator).
  function ssFactor(a) {
    var m = Math.round((a - 67) * 12);
    if (m >= 0) return 1 + m * (2 / 3) / 100;
    var e = -m; return 1 - (Math.min(e, 36) * 5 / 9 + Math.max(e - 36, 0) * 5 / 12) / 100;
  }

  // Default goal inputs. Keys match the calculator's saved reports so a report can be imported.
  var DEFAULTS = { age: 55, ret: 65, life: 92, goal: 60000, ss: 2200, claim: 67, pen: 0, penAge: 65,
    tx: 50000, td: 250000, tf: 30000, add: 12000, r1: 6, r2: 4.5, inf: 2.5, tax: 15,
    // couple mode (partner)
    p2age: 55, p2ss: 1400, p2claim: 67, p2pen: 0, survGoal: 75, penSurv: 50 };

  function inputs(g) { var o = {}; for (var k in DEFAULTS) o[k] = num(g && g[k], DEFAULTS[k]); return o; }

  // The income gap for a household. Ages are person 1's; the partner's Social Security and
  // pension start when the partner reaches their own claim age / person 1's pension age.
  function gap(g, couple) {
    var x = inputs(g);
    var A = Math.round(x.age), R = Math.max(A, Math.round(x.ret)), L = Math.max(R + 1, Math.round(x.life));
    var r1 = x.r1 / 100, r2 = x.r2 / 100, i = x.inf / 100, t = clamp(x.tax / 100, 0, 0.6), C = x.add;
    var streams = [{ amt: x.ss * 12 * ssFactor(x.claim), from: x.claim, real: true }, { amt: x.pen, from: x.penAge, real: false }];
    if (couple) {
      var off = A - Math.round(x.p2age);
      streams.push({ amt: x.p2ss * 12 * ssFactor(x.p2claim), from: x.p2claim + off, real: true });
      streams.push({ amt: x.p2pen, from: x.penAge, real: false });
    }
    var income = function (a) { var k = a - A, s = 0; streams.forEach(function (st) { if (a >= st.from) s += st.real ? st.amt * Math.pow(1 + i, k) : st.amt; }); return s; };
    var shortAt = function (a) { return Math.max(0, x.goal * Math.pow(1 + i, a - A) - income(a)); };
    var D = x.td, O = x.tx + x.tf, proj = 0, share = 0, need = 0, runOut = null;
    for (var a = A; a <= L; a++) {
      if (a === R) { proj = D + O; share = proj > 0 ? D / proj : 0; }
      if (a === L) break;
      if (a < R) { D = D * (1 + r1) + C; O *= 1 + r1; continue; }
      var tot = D + O, sh = tot > 0 ? D / tot : 0, gross = shortAt(a) / (1 - t * sh), take = Math.min(gross, tot);
      if (tot > 0) { D -= take * sh; O -= take * (1 - sh); }
      if (take < gross - 1 && runOut === null) runOut = a;
      D *= 1 + r2; O *= 1 + r2;
    }
    for (a = R; a < L; a++) need += shortAt(a) / (1 - t * share) / Math.pow(1 + r2, a - R);
    var yw = R - A, defl = Math.pow(1 + i, yw), gapF = Math.max(0, need - proj), cov = need > 0 ? Math.min(1, proj / need) : 1;
    // Extra saving per month, from now to retirement, that would close the gap.
    var m = r1 / 12, n = yw * 12, fv = n > 0 ? (m > 0 ? (Math.pow(1 + m, n) - 1) / m : n) : 0;
    var incomeAtR = income(Math.max(R, x.claim)) / Math.pow(1 + i, Math.max(R, x.claim) - A);
    return { age: A, retire: R, life: L, goal: x.goal, need: need / defl, proj: proj / defl, gapToday: gapF / defl,
      onTrack: cov, runOut: runOut, yearsToGo: yw, extraMonthly: fv > 0 ? gapF / fv : null,
      guaranteed: incomeAtR, yearGap: Math.max(0, x.goal - incomeAtR) * (1 - cov), savings: x.tx + x.td + x.tf };
  }

  // Survivor view for couples, in today's dollars at full retirement.
  function survivor(g) {
    var x = inputs(g);
    var s1 = x.ss * 12 * ssFactor(x.claim), s2 = x.p2ss * 12 * ssFactor(x.p2claim);
    var both = s1 + s2 + x.pen + x.p2pen;
    var bigger = Math.max(s1, s2);
    var if1 = bigger + x.p2pen + x.pen * x.penSurv / 100; // person 1 passes first
    var if2 = bigger + x.pen + x.p2pen * x.penSurv / 100; // partner passes first
    return { both: both, if1: if1, if2: if2, goalBoth: x.goal, goalSurv: x.goal * x.survGoal / 100,
      ssLost: s1 + s2 - bigger, worst: Math.min(if1, if2) };
  }

  // ---------- Dates, weeks and streaks ----------
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function ymd(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function parse(s) { var p = String(s).split('-'); return new Date(+p[0], +p[1] - 1, +p[2]); }
  function weekStart(d) { d = new Date(d.getFullYear(), d.getMonth(), d.getDate()); var k = (d.getDay() + 6) % 7; d.setDate(d.getDate() - k); return ymd(d); }
  function monthStart(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-01'; }
  function addWeeks(s, n) { var d = parse(s); d.setDate(d.getDate() + 7 * n); return ymd(d); }
  function addMonths(s, n) { var d = parse(s); d.setMonth(d.getMonth() + n, 1); return ymd(d); }

  // Weeks in a row with at least one check-in, counting back from this week
  // (or from last week, if this week's check-in isn't done yet).
  function streak(weeks, today) {
    var set = {}; (weeks || []).forEach(function (w) { set[w] = true; });
    var cur = weekStart(today || new Date()), n = 0, doneThisWeek = !!set[cur];
    if (!doneThisWeek) cur = addWeeks(cur, -1);
    while (set[cur]) { n++; cur = addWeeks(cur, -1); }
    var best = 0, run = 0, all = Object.keys(set).sort();
    all.forEach(function (w, j) { run = (j && addWeeks(all[j - 1], 1) === w) ? run + 1 : 1; best = Math.max(best, run); });
    return { current: n, best: best, doneThisWeek: doneThisWeek, total: all.length };
  }
  var MILESTONES = [4, 12, 26, 52, 104];
  function nextMilestone(n) { for (var j = 0; j < MILESTONES.length; j++) if (MILESTONES[j] > n) return MILESTONES[j]; return null; }

  // ---------- Couple scoreboard ----------
  // Friendly points between partners, from their own weekly check-ins. Points reward habits,
  // not dollar amounts: each person is measured against their own share of the weekly target.
  var POINTS = { checkin: 10, share: 10, debt: 5, streak: 5 };
  var GAME = { treat: '', period: 'month', who: 'winner', split: 50, done: {} };
  function game(g) {
    var o = Object.assign({}, GAME, (g && g.game) || {});
    o.period = o.period === 'week' ? 'week' : 'month';
    o.who = o.who === 'loser' ? 'loser' : 'winner';
    o.split = clamp(Math.round(num(o.split, 50) / 10) * 10, 10, 90);
    o.done = o.done && typeof o.done === 'object' ? o.done : {};
    o.treat = String(o.treat || '').slice(0, 80);
    return o;
  }
  // Points for one person's check-in. prevDone: they also checked in the week before.
  function weekPoints(c, share, prevDone) {
    var out = { points: 0, hits: [] };
    if (!c) return out;
    var add = function (k) { out.points += POINTS[k]; out.hits.push(k); };
    add('checkin');
    if (share > 0 ? num(c.saved) >= share - 0.005 : num(c.saved) > 0) add('share');
    if (num(c.debt_paid) > 0) add('debt');
    if (prevDone) add('streak');
    return out;
  }
  // The period (week or month) that a date falls in: { start, end } as YYYY-MM-DD, end exclusive.
  function period(kind, d) {
    if (kind === 'week') { var w = weekStart(d); return { start: w, end: addWeeks(w, 1) }; }
    var m = monthStart(d); return { start: m, end: addMonths(m, 1) };
  }
  function prevPeriod(kind, p) { return kind === 'week' ? { start: addWeeks(p.start, -1), end: p.start } : { start: addMonths(p.start, -1), end: p.start }; }
  // Scores for each player over weeks starting in [p.start, p.end).
  // players: [{ id, share }] where share is that person's weekly saving target.
  function score(checkins, players, p) {
    var by = {};
    (checkins || []).forEach(function (c) { by[c.user_id + '|' + c.week_start] = c; });
    var res = {};
    players.forEach(function (pl) {
      var r = { id: pl.id, points: 0, hits: 0, weeks: 0, checkins: 0, saved: 0 };
      for (var w = weekStart(parse(p.start)); w < p.end; w = addWeeks(w, 1)) {
        if (w < p.start) continue;
        r.weeks++;
        var c = by[pl.id + '|' + w], wp = weekPoints(c, pl.share, !!by[pl.id + '|' + addWeeks(w, -1)]);
        r.points += wp.points; r.hits += wp.hits.length;
        if (c) { r.checkins++; r.saved += num(c.saved); }
      }
      res[pl.id] = r;
    });
    var a = res[players[0].id], b = players[1] ? res[players[1].id] : null;
    var leader = !b || a.points === b.points ? null : (a.points > b.points ? a.id : b.id);
    return { start: p.start, end: p.end, players: res, leader: leader, lead: b ? Math.abs(a.points - b.points) : 0,
      played: a.checkins + (b ? b.checkins : 0) > 0 };
  }
  // Results for the current period, the last finished one, and a record of wins over recent ones.
  function scoreboard(checkins, players, kind, today, back) {
    today = today || new Date(); back = back || 6;
    var cur = period(kind, today), now = score(checkins, players, cur), list = [], wins = {}, p = cur;
    players.forEach(function (pl) { wins[pl.id] = 0; }); wins.tie = 0;
    for (var k = 0; k < back; k++) {
      p = prevPeriod(kind, p);
      var s = score(checkins, players, p);
      if (!s.played) continue;
      list.push(s); if (s.leader) wins[s.leader]++; else wins.tie++;
    }
    var weeksLeft = 0;
    for (var w = addWeeks(weekStart(today), 1); w < cur.end; w = addWeeks(w, 1)) weeksLeft++;
    return { now: now, last: list[0] && list[0].start === prevPeriod(kind, cur).start ? list[0] : null, history: list, wins: wins, weeksLeft: weeksLeft };
  }

  // ---------- Debt payoff ----------
  // Pays every minimum, then puts the extra on one debt at a time:
  // 'avalanche' = highest rate first (least interest), 'snowball' = smallest balance first.
  function payoff(debts, extra, method) {
    var ds = (debts || []).filter(function (d) { return !d.paid_off && num(d.balance) > 0; })
      .map(function (d) { return { id: d.id, name: d.name, bal: num(d.balance), rate: num(d.apr) / 1200, min: num(d.min_payment), month: null, interest: 0 }; });
    var budget = ds.reduce(function (s, d) { return s + d.min; }, 0) + Math.max(0, num(extra));
    var start = ds.reduce(function (s, d) { return s + d.bal; }, 0);
    if (!ds.length) return { months: 0, interest: 0, budget: 0, start: 0, debts: [], ok: true };
    var order = function () {
      return ds.filter(function (d) { return d.bal > 0.005; }).sort(method === 'snowball'
        ? function (a, b) { return a.bal - b.bal || b.rate - a.rate; }
        : function (a, b) { return b.rate - a.rate || a.bal - b.bal; });
    };
    var month = 0, interest = 0;
    while (month < 600) {
      var open = order(); if (!open.length) break;
      month++;
      open.forEach(function (d) { var it = d.bal * d.rate; d.bal += it; d.interest += it; interest += it; });
      var left = budget;
      open.forEach(function (d) { var p = Math.min(d.min, d.bal); d.bal -= p; left -= p; });
      order().forEach(function (d) { var p = Math.min(left, d.bal); d.bal -= p; left -= p; });
      ds.forEach(function (d) { if (d.month === null && d.bal <= 0.005) d.month = month; });
    }
    var ok = ds.every(function (d) { return d.month !== null; });
    return { months: ok ? month : null, interest: interest, budget: budget, start: start, ok: ok,
      debts: ds.map(function (d) { return { id: d.id, name: d.name, month: d.month, interest: d.interest }; }) };
  }
  // Smallest monthly payment (minimums plus extra) that clears every debt within `months`.
  function paymentFor(debts, months, method) {
    var mins = (debts || []).filter(function (d) { return !d.paid_off; }).reduce(function (s, d) { return s + num(d.min_payment); }, 0);
    var lo = 0, hi = (debts || []).reduce(function (s, d) { return s + num(d.balance); }, 0) + 1;
    if (hi <= 1) return 0;
    for (var k = 0; k < 40; k++) {
      var mid = (lo + hi) / 2, r = payoff(debts, mid, method);
      if (r.ok && r.months <= months) hi = mid; else lo = mid;
    }
    return Math.ceil(mins + hi);
  }

  // ---------- Lessons ----------
  // Each lesson has a test (does it fit this member's numbers?) and text built from their numbers.
  var $ = function (v) { return '$' + Math.round(v).toLocaleString('en-US'); };
  var LESSONS = [
    { id: 'rule72', title: 'The Rule of 72', when: function () { return true; },
      text: function (c) { var r = c.x.r1 || 6, y = 72 / r, w = c.weekSaved || 100;
        return 'Divide 72 by your growth rate to see how many years it takes money to double. At ' + r + '%, that is about ' + y.toFixed(0) + ' years. So ' + $(w) + ' saved today could be about ' + $(w * Math.pow(2, c.g.yearsToGo / y)) + ' by the time you retire in ' + c.g.yearsToGo + ' years. Every early dollar does more work than a late one.'; } },
    { id: 'ssTiming', title: 'Why Social Security timing matters', when: function (c) { return c.x.claim < 70; },
      text: function (c) { var now = c.x.ss * 12 * ssFactor(c.x.claim), at70 = c.x.ss * 12 * ssFactor(70);
        return 'Claiming at ' + c.x.claim + ' gives you about ' + $(now) + ' a year. Waiting until 70 would raise it to about ' + $(at70) + ' a year, for life, with cost-of-living raises. That is ' + $(at70 - now) + ' more every year. Waiting is not right for everyone, but it is one of the few ways to get more guaranteed income.'; } },
    { id: 'inflation', title: 'Inflation quietly raises your target', when: function () { return true; },
      text: function (c) { var f = c.x.goal * Math.pow(1 + c.x.inf / 100, c.g.yearsToGo);
        return 'Your goal of ' + $(c.x.goal) + ' a year is in today\'s dollars. At ' + c.x.inf + '% inflation, it takes about ' + $(f) + ' a year to buy the same things when you retire. Your dashboard already allows for this, which is why the gap can look bigger than you expect.'; } },
    { id: 'gapMonthly', title: 'Turning the gap into a monthly number', when: function (c) { return c.g.gapToday > 1 && c.g.extraMonthly; },
      text: function (c) { return 'Your gap is about ' + $(c.g.gapToday) + ' in today\'s dollars. That sounds big, but spread over ' + c.g.yearsToGo + ' years with growth, it is about ' + $(c.g.extraMonthly) + ' a month of extra saving. A big number becomes a monthly habit.'; } },
    { id: 'onTrack', title: 'What "on track" means', when: function (c) { return c.g.onTrack >= 1; },
      text: function (c) { return 'On these numbers your savings cover your planned income for life. The next risks to think about are a market drop right before or after you retire, and living longer than you planned. Both are worth a look on your next call with Carmen.'; } },
    { id: 'floor', title: 'An income floor', when: function () { return true; },
      text: function (c) { var pct = c.x.goal > 0 ? Math.min(100, c.g.guaranteed / c.x.goal * 100) : 0;
        return 'Social Security and pensions pay for life, no matter what markets do. Yours cover about ' + pct.toFixed(0) + '% of your income goal. The rest comes from savings, which can run out. Many retirees aim to cover their basic bills with lifetime income and use savings for the extras.'; } },
    { id: 'sequence', title: 'Sequence risk', when: function (c) { return c.g.yearsToGo <= 10; },
      text: function (c) { return 'You are ' + c.g.yearsToGo + ' years from retiring. A market drop in the first few years of retirement hurts more than the same drop later, because you are selling investments while they are down to pay the bills. Having one or two years of spending in safer places can soften that.'; } },
    { id: 'rmd', title: 'Required minimum distributions', when: function (c) { return c.x.td > 0; },
      text: function (c) { return 'Your ' + $(c.x.td) + ' in tax-deferred accounts (like a 401(k) or traditional IRA) is taxed when it comes out, and from age 73 or 75 the IRS requires you to take some out each year. That is why your dashboard sets aside ' + c.x.tax + '% for tax on those withdrawals.'; } },
    { id: 'debtRate', title: 'Paying off a card is a guaranteed return', when: function (c) { return c.topRate > 8; },
      text: function (c) { return 'Your highest debt rate is ' + c.topRate.toFixed(1) + '%. Every dollar you pay off saves that rate in interest, guaranteed. Few investments promise that, so clearing high-rate debt first is often the fastest way to free up money for retirement.'; } },
    { id: 'expenses', title: 'Why tracking spending helps', when: function (c) { return !c.hasExpenses; },
      text: function () { return 'Most people underestimate their spending by 10 to 20%. Logging one month of expenses shows what you really spend, which is the best guide to what you will need in retirement. Try it on the Expenses tab this month.'; } },
    { id: 'survivor', title: 'When one partner passes', when: function (c) { return c.couple; },
      text: function (c) { var s = survivor(c.x); return 'When one of you passes, the household keeps only the larger of your two Social Security checks. On your numbers, about ' + $(s.ssLost) + ' a year of Social Security would stop, while many costs stay the same. The survivor view on your Household tab shows the details.'; } },
    { id: 'catchup', title: 'Catch-up contributions', when: function (c) { return c.x.age >= 50 && c.g.gapToday > 1; },
      text: function () { return 'From age 50 the IRS lets you put extra into a 401(k) or IRA each year, called catch-up contributions. If your employer offers a 401(k), this is one of the simplest ways to grow your monthly saving and cut your tax bill at the same time.'; } },
    { id: 'streak', title: 'Why weekly check-ins work', when: function () { return true; },
      text: function () { return 'Small actions repeated often beat big one-off plans. People who look at their money regularly tend to save more and spend less on things they don\'t value. Two minutes a week is enough.'; } }
  ];
  function lessonsFor(c) { return LESSONS.filter(function (l) { try { return l.when(c); } catch (e) { return false; } }); }
  // One lesson per week, rotating through the ones that fit.
  function lessonOfWeek(c, today) {
    var list = lessonsFor(c); if (!list.length) return null;
    var wk = Math.floor(parse(weekStart(today || new Date())).getTime() / 6048e5);
    var l = list[((wk % list.length) + list.length) % list.length];
    return { id: l.id, title: l.title, text: l.text(c) };
  }

  var TIPS = [
    'Round up: move the change from this week\'s purchases into savings.',
    'Check one subscription you rarely use and cancel it.',
    'Set your next raise to go straight into your 401(k) before you get used to it.',
    'Pay a little more than the minimum on your highest-rate card.',
    'Write down one thing you are saving for. A clear reason makes saving easier.',
    'Look up your Social Security statement at ssa.gov/myaccount.',
    'Plan one no-spend day this week.',
    'Before a big purchase, wait 48 hours.'
  ];
  function tipOfWeek(today) { var wk = Math.floor(parse(weekStart(today || new Date())).getTime() / 6048e5); return TIPS[((wk % TIPS.length) + TIPS.length) % TIPS.length]; }

  // Three suggested focus points for next month.
  function actions(c) {
    var a = [];
    if (c.monthSaved < c.monthTarget) a.push('Save ' + $(c.monthTarget - c.monthSaved) + ' more to hit this month\'s target of ' + $(c.monthTarget) + '.');
    else if (c.monthTarget > 0) a.push('You hit your saving target. Keep the same amount going next month.');
    if (c.topRate > 8) a.push('Put any extra toward the ' + c.topRate.toFixed(1) + '% debt first.');
    if (!c.hasExpenses) a.push('Log this month\'s expenses so you can see where the money goes.');
    if (c.g.gapToday > 1 && c.g.extraMonthly) a.push('Find ' + $(Math.min(c.g.extraMonthly, 200)) + ' a month to add to savings; it moves your gap the most.');
    if (c.x.claim < 70) a.push('Read this week\'s lesson on Social Security timing.');
    a.push('Do your weekly check-in every week this month to grow your streak.');
    return a.slice(0, 3);
  }

  // Weekly check-in reminder at a day and time the member picks (local time).
  // day: 0 = Sunday ... 6 = Saturday; time: 'HH:MM'. Starts on the next such day.
  var DAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
  var TITLE = 'Retire Rich weekly check-in (2 minutes)';
  function firstReminder(day, time) {
    var hm = String(time || '18:00').split(':'), d = new Date();
    d.setHours(+hm[0] || 0, +hm[1] || 0, 0, 0);
    var add = ((+day - d.getDay()) + 7) % 7; if (add === 0 && d < new Date()) add = 7;
    d.setDate(d.getDate() + add); return d;
  }
  function local(d) { return d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + 'T' + pad(d.getHours()) + pad(d.getMinutes()) + '00'; }
  function details(url) { return 'Log what you saved this week and keep your streak going: ' + url; }
  function reminderIcs(url, day, time) {
    var s = firstReminder(day == null ? 0 : day, time), stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
    return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Retire Rich//Membership//EN', 'BEGIN:VEVENT',
      'UID:weekly-checkin-' + stamp + '@retire-rich', 'DTSTAMP:' + stamp, 'DTSTART:' + local(s), 'DURATION:PT10M',
      'RRULE:FREQ=WEEKLY;BYDAY=' + DAYS[s.getDay()], 'SUMMARY:' + TITLE,
      'DESCRIPTION:' + details(url), 'URL:' + url,
      'BEGIN:VALARM', 'TRIGGER:PT0M', 'ACTION:DISPLAY', 'DESCRIPTION:Weekly check-in', 'END:VALARM',
      'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
  }
  // Google Calendar: a repeating weekly event in the member's own time zone.
  function googleReminderUrl(url, day, time) {
    var s = firstReminder(day, time), e = new Date(s.getTime() + 10 * 60000), tz = '';
    try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (x) {}
    var q = new URLSearchParams({ action: 'TEMPLATE', text: TITLE, dates: local(s) + '/' + local(e), details: details(url), recur: 'RRULE:FREQ=WEEKLY;BYDAY=' + DAYS[s.getDay()] });
    if (tz) q.set('ctz', tz);
    return 'https://calendar.google.com/calendar/render?' + q.toString();
  }
  // Outlook / Microsoft 365: its add-event link can't set a repeat, so the member picks "Repeat: weekly".
  function outlookReminderUrl(url, day, time, work) {
    var s = firstReminder(day, time), e = new Date(s.getTime() + 10 * 60000);
    var q = new URLSearchParams({ path: '/calendar/action/compose', rru: 'addevent', subject: TITLE, body: details(url), startdt: s.toISOString(), enddt: e.toISOString() });
    return (work ? 'https://outlook.office.com' : 'https://outlook.live.com') + '/calendar/0/deeplink/compose?' + q.toString();
  }

  // Event body for the Google Calendar API (events.insert): a weekly repeating check-in
  // with a popup reminder, in the member's own time zone.
  function googleEvent(url, day, time) {
    var s = firstReminder(day, time), e = new Date(s.getTime() + 10 * 60000), tz = 'UTC';
    try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch (x) {}
    var iso = function (d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + 'T' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':00'; };
    return { summary: TITLE, description: details(url), source: { title: 'Retire Rich dashboard', url: url },
      start: { dateTime: iso(s), timeZone: tz }, end: { dateTime: iso(e), timeZone: tz },
      recurrence: ['RRULE:FREQ=WEEKLY;BYDAY=' + DAYS[s.getDay()]],
      reminders: { useDefault: false, overrides: [{ method: 'popup', minutes: 0 }] } };
  }

  var api = { DEFAULTS: DEFAULTS, inputs: inputs, gap: gap, survivor: survivor, ssFactor: ssFactor,
    ymd: ymd, parse: parse, weekStart: weekStart, monthStart: monthStart, addWeeks: addWeeks, addMonths: addMonths,
    streak: streak, nextMilestone: nextMilestone, MILESTONES: MILESTONES, payoff: payoff, paymentFor: paymentFor,
    POINTS: POINTS, game: game, weekPoints: weekPoints, period: period, prevPeriod: prevPeriod, score: score, scoreboard: scoreboard,
    LESSONS: LESSONS, lessonsFor: lessonsFor, lessonOfWeek: lessonOfWeek, tipOfWeek: tipOfWeek, actions: actions, reminderIcs: reminderIcs, googleReminderUrl: googleReminderUrl, outlookReminderUrl: outlookReminderUrl, firstReminder: firstReminder, googleEvent: googleEvent };
  if (typeof module === 'object' && module.exports) module.exports = api; else root.MB = api;
})(this);
