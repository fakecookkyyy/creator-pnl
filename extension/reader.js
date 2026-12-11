// Reads the numbers YouTube Studio shows on the Overview page.
// It knows the new layout ("Channel insights") and the classic one ("Channel
// analytics"), which some extensions such as OG Studio bring back.
// Daily numbers and the Shorts / long-form split are not on Overview, so those come
// from YouTube's own reports in Advanced mode.
// It only looks at the page and presses YouTube's own buttons. It never touches
// cookies, tokens or YouTube's private API.
// It can read the page you are on, or a hidden copy of Studio in a frame.
'use strict';

const createReader = ({ document, location }) => {
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
    'August', 'September', 'October', 'November', 'December'];
  const VALUE = /^[+\-−]?\s?[^\d\s.,+\-−]{0,4}\s?\d[\d.,]*\s?[KMB]?$/;
  const DATE = /^([A-Z][a-z]{2}) (\d{1,2}), (\d{4})$/;

  const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

  async function waitFor(check, timeout, message) {
    const end = Date.now() + timeout;
    for (;;) {
      const result = check();
      if (result) return result;
      if (Date.now() > end) throw new Error(message);
      await sleep(200);
    }
  }

  const isOverview = () =>
    /^\/channel\/[\w-]+\/analytics\/(hub_overview|tab-overview)(\/period-[\w,%-]+)?\/?$/.test(location.pathname);

  // Text of every childless element under `root`, in page order.
  const leafTexts = (root) => [...root.querySelectorAll('*')]
    .filter((el) => !el.childElementCount)
    .map((el) => el.textContent.trim())
    .filter(Boolean);

  function findCard(title) {
    return [...document.querySelectorAll('yt-card-view-model')]
      .find((card) => card.querySelector('h2')?.textContent.trim() === title) || null;
  }

  // The first number after the card's title, exactly as YouTube wrote it.
  function cardValue(title) {
    const card = findCard(title);
    if (!card) return null;
    return leafTexts(card).find((text) => VALUE.test(text)) || null;
  }

  // First date on the Views chart, which tells us which period is on screen.
  function chartStart() {
    const card = findCard('Views');
    const match = card && leafTexts(card).map((text) => DATE.exec(text)).find(Boolean);
    return match ? { month: match[1], day: Number(match[2]), year: match[3], text: match[0] } : null;
  }

  const chips = () => [...document.querySelectorAll('chip-bar-view-model button')];
  const menuChip = () => chips().find((chip) => chip.getAttribute('role') === 'combobox') || null;

  // ---- Classic layout ----------------------------------------------------

  const CLASSIC = { views: 'EXTERNAL_VIEWS', subs: 'SUBSCRIBERS_NET_CHANGE', revenue: 'TOTAL_ESTIMATED_EARNINGS' };
  const PICKER = { '28d': '4_weeks', month: 'current_month', lifetime: 'lifetime' };
  const isClassic = () => Boolean(document.getElementById(`${CLASSIC.views}-tab`));
  const firstValue = (root) => (root && leafTexts(root).find((text) => VALUE.test(text))) || null;
  // The date picker shows two lines, such as "Dec 1 – 9, 2026" and "December".
  const pickerTexts = () => {
    const picker = document.querySelector('yta-time-picker');
    return picker ? leafTexts(picker) : [];
  };

  async function pickClassic(period) {
    const trigger = await waitFor(() => document.querySelector('yta-time-picker ytcp-dropdown-trigger'),
      10000, 'Could not find the date menu on the Overview page.');
    trigger.click();
    const item = await waitFor(
      () => [...document.querySelectorAll(`tp-yt-paper-item[test-id="${PICKER[period]}"]`)]
        .find((el) => el.getClientRects().length),
      6000, 'YouTube does not offer this period for this channel yet.');
    const label = item.textContent.trim();
    item.click();
    await waitFor(() => pickerTexts().includes(label), 10000, `YouTube did not switch to "${label}".`);
  }

  // ---- Both layouts ------------------------------------------------------

  const periodValues = () => (isClassic()
    ? Object.fromEntries(Object.entries(CLASSIC)
      .map(([key, metric]) => [key, firstValue(document.getElementById(`${metric}-tab`))]))
    : { views: cardValue('Views'), subs: cardValue('Subscribers'), revenue: cardValue('Estimated revenue') });

  // Text that changes with the period on screen.
  const periodMark = () => (isClassic() ? pickerTexts().join(' ') : chartStart()?.text);

  function isThisMonth(name) {
    if (isClassic()) {
      return pickerTexts().includes(name) && pickerTexts().some((text) => text.startsWith(`${name.slice(0, 3)} 1`));
    }
    const start = chartStart();
    return Boolean(start) && start.day === 1 && start.month === name.slice(0, 3);
  }

  // Total subscribers and 48-hour views.
  function liveValues() {
    if (!isClassic()) return { totalSubs: cardValue('Total subscribers'), views48: cardValue('48 hour views') };
    const boxes = [...document.querySelectorAll('yta-latest-activity-card .metric-container')];
    const box = (pattern) => boxes.find((el) => pattern.test(el.textContent));
    return { totalSubs: firstValue(box(/Subscribers/)), views48: firstValue(box(/48 hours/)) };
  }

  async function pick(period) {
    if (isClassic()) return pickClassic(period);
    if (period === '28d') {
      const chip = chips().find((el) => el.textContent.trim() === '28 days');
      if (chip && chip.getAttribute('aria-selected') !== 'true') chip.click();
      return undefined;
    }
    return pickFromMenu(period === 'month' ? MONTHS[new Date().getMonth()] : 'Lifetime');
  }

  async function pickFromMenu(label) {
    const chip = await waitFor(menuChip, 10000, 'Could not find the "More" button on the Overview page.');
    if (chip.textContent.trim() === label) return;
    chip.click();
    const item = await waitFor(
      () => [...document.querySelectorAll('yt-list-item-view-model')]
        .find((el) => el.getClientRects().length && el.textContent.trim() === label),
      6000, `YouTube does not offer "${label}" for this channel yet.`
    );
    (item.querySelector('button, a') || item).click();
    await waitFor(() => menuChip()?.textContent.trim() === label, 10000,
      `YouTube did not switch to "${label}".`);
  }

  // Waits until the numbers belong to the new period and stop changing.
  async function settledValues(isRightPeriod) {
    let last = '';
    let since = Date.now();
    return waitFor(() => {
      const values = periodValues();
      const key = JSON.stringify([values, periodMark()]);
      if (key !== last) {
        last = key;
        since = Date.now();
      }
      return values.views && values.subs && isRightPeriod(Date.now() - since) &&
        Date.now() - since > 1500 ? values : null;
    }, 25000, 'YouTube did not finish loading these numbers. Please try again.');
  }

  function channel() {
    const img = document.querySelector('ytcp-navigation-drawer img.thumbnail');
    return { name: img?.alt.trim() || '', avatar: img?.src || '' };
  }

  // ---- Content type report -----------------------------------------------

  const isReport = () => /^\/channel\/[\w-]+\/analytics\/[\w-]+(\/period-[\w,%-]+)?\/explore$/.test(location.pathname);

  function reportUrl() {
    const id = /^\/channel\/([\w-]+)/.exec(location.pathname)[1];
    const query = new URLSearchParams([
      ['entity_type', 'CHANNEL'], ['entity_id', id], ['time_period', '4_weeks'],
      ['explore_type', 'TABLE_AND_CHART'], ['metrics_computation_type', 'DELTA'],
      ['metric', 'EXTERNAL_VIEWS'], ['granularity', 'DAY'],
      ['t_metrics', 'EXTERNAL_VIEWS'], ['t_metrics', 'SUBSCRIBERS_NET_CHANGE'],
      ['t_metrics', 'TOTAL_ESTIMATED_EARNINGS'], ['dimension', 'CREATOR_CONTENT_TYPE'],
      ['o_column', 'EXTERNAL_VIEWS'], ['o_direction', 'ANALYTICS_ORDER_DIRECTION_DESC']
    ]);
    return `/channel/${id}/analytics/tab-overview/period-default/explore?${query}`;
  }

  // "7.9M" -> 7900000, "$1,234.50" -> 1234.5, "—" -> null
  function toNumber(text) {
    const match = /([\d.,]+)\s?([KMB])?$/.exec(text || '');
    if (!match) return null;
    const size = Number(match[1].replace(/,/g, '')) * ({ K: 1e3, M: 1e6, B: 1e9 }[match[2]] || 1);
    return /^[^\d]*[-−]/.test(text) ? -size : size;
  }

  // The table has a Total row, then one row per type. YouTube calls long-form "Videos".
  const TYPES = { long: 'Videos', shorts: 'Shorts' };

  function readReport() {
    const titles = [...document.querySelectorAll('yta-explore-table-header-cell #header-title')]
      .map((el) => el.textContent.trim());
    const values = (row) => {
      const cells = [...row.querySelectorAll('.metric-column .value')].map((el) => el.textContent.trim());
      const pick = (title) => {
        const text = cells[titles.indexOf(title)];
        return VALUE.test(text || '') ? text : null;
      };
      return { views: pick('Views'), subs: pick('Subscribers'), revenue: pick('Estimated revenue') };
    };
    const totalRow = document.querySelector('yta-explore-table-row.total-row');
    const total = totalRow && values(totalRow);
    if (!total?.views) return null;
    const rows = [...document.querySelectorAll('yta-explore-table-row.breakdown-row')];
    const row = (name) => {
      const found = rows.find((el) => leafTexts(el)[0] === name);
      return found ? values(found) : null;
    };
    const sum = (key) => rows.reduce((all, el) => all + (toNumber(values(el)[key]) || 0), 0);
    return { total, long: row(TYPES.long), shorts: row(TYPES.shorts), sum: { views: sum('views'), subs: sum('subs') } };
  }

  const shown = (selector) => [...document.querySelectorAll(selector)].find((el) => el.getClientRects().length);

  // Such as ["Nov 12 – Dec 9, 2026", "Last 28 days"].
  const reportDates = () => {
    const picker = document.querySelector('yta-explore-page yta-time-picker');
    return picker ? leafTexts(picker) : [];
  };

  // "Nov 12 – Dec 9, 2026" -> the last day, and the day before it.
  function lastDays() {
    const text = reportDates().find((line) => /\d, \d{4}$/.test(line));
    const month = text?.match(/[A-Z][a-z]{2}/g)?.at(-1);
    const [, day, year] = /(\d{1,2}), (\d{4})$/.exec(text || '') || [];
    const index = MONTHS.findIndex((name) => name.startsWith(month));
    if (!year || index < 0) return null;
    return [0, 1].map((back) => new Date(Number(year), index, Number(day) - back)
      .toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }));
  }

  // Runs `change`, then waits for a table that is new and has stopped changing.
  async function nextReport(change, isRight = () => true) {
    const oldDates = reportDates().join();
    const old = JSON.stringify(readReport());
    await change();
    let last = '';
    let since = Date.now();
    return waitFor(() => {
      const report = readReport();
      const key = JSON.stringify(report);
      if (key !== last) {
        last = key;
        since = Date.now();
      }
      // Two periods of a new channel can be identical, so accept that after a while.
      return report && reportDates().join() !== oldDates && isRight() &&
        Date.now() - since > (key === old ? 5000 : 800) ? report : null;
    }, 12000, 'YouTube did not load this period.');
  }

  async function openDates(id) {
    const trigger = shown('yta-explore-page yta-time-picker ytcp-dropdown-trigger');
    if (!trigger) throw new Error('No date menu.');
    trigger.click();
    (await waitFor(() => shown(`tp-yt-paper-item[test-id="${id}"]`), 4000, 'This period is not offered.')).click();
  }

  async function pickDates(first, last) {
    await openDates('fixed');
    const picker = await waitFor(() => shown('ytcp-date-period-picker'), 4000, 'No date boxes.');
    const boxes = await waitFor(() => {
      const found = [...picker.querySelectorAll('input')].filter((el) => el.getClientRects().length);
      return found.length === 2 ? found : null;
    }, 4000, 'No date boxes.');
    for (const [box, date] of [[boxes[0], first], [boxes[1], last]]) {
      box.focus();
      box.value = date;
      box.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
      box.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
      box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 13, bubbles: true, composed: true }));
      box.blur();
      await sleep(250);
    }
    picker.querySelector('#apply-button').click();
  }

  // Reads every period in the report. One that does not load is left out.
  async function readReports(days28) {
    const reports = { '28d': days28 };
    const days = lastDays();
    if (days) {
      const [last, previous] = days;
      reports.daily = await optional(() => nextReport(() => pickDates(last, last), () => reportDates().includes(last)));
      if (reports.daily) reports.daily.date = last;
      reports['48h'] = await optional(() => nextReport(() => pickDates(previous, last)));
    }
    reports.month = await optional(() => nextReport(() => openDates('current_month')));
    reports.lifetime = await optional(() => nextReport(() => openDates('lifetime')));
    await optional(() => nextReport(() => openDates('4_weeks')));
    return reports;
  }

  async function leaveReport() {
    const buttons = [...document.querySelectorAll('yta-explore-page #icon-buttons-right ytcp-icon-button')]
      .filter((el) => el.getClientRects().length);
    const close = buttons.find((el) => /close/i.test(el.id + el.getAttribute('aria-label'))) || buttons.at(-1);
    if (!close) throw new Error('Could not get back to your Overview page. Try again.');
    close.click();
    await waitFor(isOverview, 10000, 'Could not get back to your Overview page. Try again.');
  }

  // ---- Everything together ------------------------------------------------

  const close = (a, b) => a === null || b === null ||
    Math.abs(a - b) <= Math.max(10, 0.1 * Math.max(Math.abs(a), Math.abs(b)));

  // The rows of a report have to add up to its total.
  const addsUp = (report) => ['views', 'subs'].every((key) => close(toNumber(report.total[key]), report.sum[key]));

  // The report and Overview are two separate views of the same 28 days.
  // If they disagree, something changed a number on the page.
  function checkMatch(report, overview) {
    const same = ['views', 'subs'].every((key) => close(toNumber(report.total[key]), toNumber(overview[key])));
    if (!same || !addsUp(report)) {
      throw new Error('These numbers do not match each other, so no card was made. Try again.');
    }
  }

  // A period YouTube does not offer (such as a month that just began) is left out.
  async function optional(work) {
    try {
      return await work();
    } catch {
      return null;
    }
  }

  // The classic layout renames the period before its numbers arrive, so wait for the
  // numbers themselves to change. A new channel can have the same numbers for two
  // periods, so accept those after they have stayed put for a long time.
  function changedFrom(before) {
    const old = JSON.stringify(before);
    return (stableFor) => !isClassic() || JSON.stringify(periodValues()) !== old || stableFor > 12000;
  }

  // OG Studio can cover Overview with its own copy. YouTube's page is still there
  // underneath, so show it while reading (our own overlay is on top).
  function uncover() {
    const style = document.createElement('style');
    style.textContent = 'html.og-active main#main > .all-pages.all-pages { display: block !important; }';
    document.head.append(style);
    return () => style.remove();
  }

  async function readAll(progress) {
    if (!document.documentElement.lang.startsWith('en')) {
      throw new Error('Creator PnL needs YouTube Studio to be in English for now.');
    }
    const cover = uncover();
    try {
      return await readPages(progress);
    } finally {
      cover();
    }
  }

  async function readPages(progress) {
    progress('Reading your daily stats…');
    const report = await waitFor(() => reportDates().length && readReport(), 30000,
      'YouTube did not load your daily stats. Try again.');
    const reports = await readReports(report);
    await leaveReport();

    progress('Reading your Overview…');
    await waitFor(() => periodValues().views && liveValues().views48 && liveValues().totalSubs,
      30000, 'YouTube did not load your Overview numbers. Try again.');
    let changed = () => true;
    if (!isClassic() || !pickerTexts().includes('Last 28 days')) {
      changed = changedFrom(periodValues());
      await pick('28d');
    }
    const days28 = await settledValues(changed);
    checkMatch(report, days28);
    const { totalSubs, views48 } = liveValues();

    progress('Reading this month…');
    const month = await optional(async () => {
      changed = changedFrom(periodValues());
      await pick('month');
      return settledValues((stableFor) => isThisMonth(MONTHS[new Date().getMonth()]) && changed(stableFor));
    });

    progress('Reading your lifetime stats…');
    const lifetime = await optional(async () => {
      const before = periodMark();
      changed = changedFrom(periodValues());
      await pick('lifetime');
      // A very new channel can start on the same date, so accept that once it is stable.
      const values = await settledValues((stableFor) => (
        (periodMark() !== before || stableFor > 8000) && changed(stableFor)));
      return { ...values, subs: totalSubs };
    });

    // Leave out the split of a period whose report does not add up or match Overview.
    const overview = { '28d': days28, month, lifetime: lifetime && { views: lifetime.views } };
    const split = { long: {}, shorts: {} };
    for (const [period, found] of Object.entries(reports)) {
      const expected = overview[period];
      if (!found || !addsUp(found) || (expected && !close(toNumber(found.total.views), toNumber(expected.views)))) continue;
      for (const type of Object.keys(TYPES)) split[type][period] = found[type];
    }
    const { daily, '48h': two } = reports;
    return {
      periods: {
        daily: daily && addsUp(daily) ? { ...daily.total, date: daily.date } : null,
        // Overview has 48-hour views only, so subs and revenue use the last two full days.
        '48h': { views: views48, subs: two?.total.subs, revenue: two?.total.revenue },
        '28d': days28,
        month,
        lifetime
      },
      split,
      totalSubs,
      channel: channel(),
      readAt: Date.now()
    };
  }

  return Object.freeze({ isOverview, isReport, isClassic, reportUrl, menuChip, readAll });
};

const FlexReader = createReader(window);
