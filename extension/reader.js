// Reads the numbers YouTube Studio shows on the Overview page.
// It knows the new layout ("Channel insights") and the classic one ("Channel
// analytics"), which some extensions such as OG Studio bring back.
// Daily numbers and the Shorts / long-form split are not on Overview, so those come
// from YouTube's own reports in Advanced mode.
// It only looks at the page and presses YouTube's own buttons. It never touches
// cookies, tokens or YouTube's private API.
// It reads two hidden copies of Studio: one on Overview, one on the report.
'use strict';

// `step` is called each time one more thing has been read, for the loading bar.
const createReader = ({ document, location }, step = () => {}) => {
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
    'August', 'September', 'October', 'November', 'December'];
  const VALUE = /^[+\-−]?\s?[^\d\s.,+\-−]{0,4}\s?\d[\d.,]*\s?[KMB]?$/;
  const DATE = /^([A-Z][a-z]{2}) (\d{1,2}), (\d{4})$/;

  const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

  async function waitFor(check, timeout, message) {
    let spent = 0;
    for (;;) {
      const result = check();
      if (result) return result;
      if (spent > timeout) throw new Error(message);
      const before = Date.now();
      await sleep(100);
      // Browsers slow down a tab you are not looking at, and a computer can go to sleep.
      // Neither is YouTube's fault, so that time does not count.
      if (!window.document.hidden) spent += Math.min(1000, Date.now() - before);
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
        Date.now() - since > 1000 ? values : null;
    }, 25000, 'YouTube did not finish loading these numbers. Please try again.');
  }

  function channel() {
    const img = document.querySelector('ytcp-navigation-drawer img.thumbnail');
    return { name: img?.alt.trim() || '', avatar: img?.src || '' };
  }

  // ---- Content type report -----------------------------------------------

  const channelId = () => /^\/channel\/([\w-]+)/.exec(location.pathname)?.[1];
  const overviewUrl = () => `/channel/${channelId()}/analytics/tab-overview/period-default`;

  function reportUrl() {
    const id = channelId();
    const query = new URLSearchParams([
      ['entity_type', 'CHANNEL'], ['entity_id', id], ['time_period', '4_weeks'],
      ['explore_type', 'TABLE_AND_CHART'], ['metrics_computation_type', 'DELTA'],
      ['metric', 'EXTERNAL_VIEWS'], ['granularity', 'DAY'],
      ['t_metrics', 'EXTERNAL_VIEWS'], ['t_metrics', 'SUBSCRIBERS_NET_CHANGE'],
      ['t_metrics', 'TOTAL_ESTIMATED_EARNINGS'], ['dimension', 'CREATOR_CONTENT_TYPE'],
      ['o_column', 'EXTERNAL_VIEWS'], ['o_direction', 'ANALYTICS_ORDER_DIRECTION_DESC']
    ]);
    return `${overviewUrl()}/explore?${query}`;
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

  // "Nov 12 – Dec 9, 2026" -> the last day, and the four days before it.
  function lastDays() {
    const text = reportDates().find((line) => /\d, \d{4}$/.test(line));
    const month = text?.match(/[A-Z][a-z]{2}/g)?.at(-1);
    const [, day, year] = /(\d{1,2}), (\d{4})$/.exec(text || '') || [];
    const index = MONTHS.findIndex((name) => name.startsWith(month));
    if (!year || index < 0) return null;
    return [0, 1, 2, 3, 4].map((back) => new Date(Number(year), index, Number(day) - back)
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
        Date.now() - since > (key === old ? 5000 : 500) ? report : null;
    }, 12000, 'YouTube did not load this period.');
  }

  async function openDates(id) {
    (await waitFor(() => shown('yta-explore-page yta-time-picker ytcp-dropdown-trigger'), 8000, 'No date menu.')).click();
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
      box.value = date;
      box.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
      box.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
      box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 13, bubbles: true, composed: true }));
      await sleep(250);
    }
    picker.querySelector('#apply-button').click();
  }

  const oneDay = (day) => optional(() => nextReport(() => pickDates(day, day), () => reportDates().includes(day)));
  const twoDays = (first, last) => optional(() => nextReport(() => pickDates(first, last)));

  // YouTube has revenue about a day later than views. When the last day has none yet,
  // this finds the latest day that does, and the two days that end on it.
  async function lateRevenue(days) {
    for (const back of [1, 2, 3]) {
      const daily = await oneDay(days[back]);
      if (!daily) return null;
      if (daily.total.revenue) return { date: days[back], daily, '48h': await twoDays(days[back + 1], days[back]) };
    }
    return null;
  }

  // Reads every period in the report. One that does not load is left out.
  async function readReports(days28) {
    const reports = { '28d': days28 };
    step();
    const days = lastDays();
    if (!days) {
      step();
      step();
    } else {
      const [last, previous] = days;
      reports.daily = await oneDay(last);
      if (reports.daily) reports.daily.date = last;
      step();
      reports['48h'] = await twoDays(previous, last);
      if (reports.daily && !reports.daily.total.revenue && toNumber(days28.total.revenue)) {
        const late = await lateRevenue(days);
        for (const period of ['daily', '48h']) {
          if (reports[period]) useRevenue(reports[period], late?.[period], late?.date);
        }
      }
      step();
    }
    reports.month = await optional(() => nextReport(() => openDates('current_month')));
    step();
    reports.lifetime = await optional(() => nextReport(() => openDates('lifetime')));
    step();
    return reports;
  }

  // ---- Everything together ------------------------------------------------

  const close = (a, b) => a === null || b === null ||
    Math.abs(a - b) <= Math.max(10, 0.1 * Math.max(Math.abs(a), Math.abs(b)));

  // The rows of a report have to add up to its total.
  const addsUp = (report) => ['views', 'subs'].every((key) => close(toNumber(report.total[key]), report.sum[key]));

  // Puts the revenue of an earlier day in a report. Without one there is no revenue,
  // because a range that includes a day without it would be too low.
  function useRevenue(report, from, date) {
    const good = from && addsUp(from) ? from : null;
    for (const key of ['total', ...Object.keys(TYPES)]) {
      if (report[key]) report[key].revenue = good?.[key]?.revenue || null;
    }
    if (good) report.revenueDate = date;
  }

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

  // `patience` is how long the first numbers may take to show up.
  async function readReportPage(patience) {
    const report = await waitFor(() => reportDates().length && readReport(), patience,
      'YouTube did not load your daily stats. Try again.');
    return readReports(report);
  }

  async function readOverviewPage(patience) {
    if (!document.documentElement.lang.startsWith('en')) {
      const error = new Error('Creator PnL needs YouTube Studio to be in English for now.');
      error.final = true; // Trying again will not help.
      throw error;
    }
    const cover = uncover();
    try {
      return await readOverview(patience);
    } finally {
      cover();
    }
  }

  async function readOverview(patience) {
    await waitFor(() => periodValues().views && liveValues().views48 && liveValues().totalSubs,
      patience, 'YouTube did not load your Overview numbers. Try again.');
    let changed = () => true;
    if (!isClassic() || !pickerTexts().includes('Last 28 days')) {
      changed = changedFrom(periodValues());
      await pick('28d');
    }
    const days28 = await settledValues(changed);
    const { totalSubs, views48 } = liveValues();
    step();

    const month = await optional(async () => {
      changed = changedFrom(periodValues());
      await pick('month');
      return settledValues((stableFor) => isThisMonth(MONTHS[new Date().getMonth()]) && changed(stableFor));
    });
    step();

    const lifetime = await optional(async () => {
      const before = periodMark();
      changed = changedFrom(periodValues());
      await pick('lifetime');
      // A very new channel can start on the same date, so accept that once it is stable.
      const values = await settledValues((stableFor) => (
        (periodMark() !== before || stableFor > 8000) && changed(stableFor)));
      return { ...values, subs: totalSubs };
    });
    step();
    await optional(() => waitFor(() => channel().avatar, 5000, 'No picture.'));
    return { days28, month, lifetime, totalSubs, views48, channel: channel() };
  }

  // Puts the two pages together, after checking that they agree.
  function combine(reports, { days28, month, lifetime, totalSubs, views48, channel: owner }) {
    checkMatch(reports['28d'], days28);
    // Leave out the split of a period whose report does not add up or match Overview.
    const overview = { '28d': days28, month, lifetime: lifetime && { views: lifetime.views } };
    const split = { long: {}, shorts: {} };
    for (const [period, found] of Object.entries(reports)) {
      const expected = overview[period];
      if (!found || !addsUp(found) || (expected && !close(toNumber(found.total.views), toNumber(expected.views)))) continue;
      for (const type of Object.keys(TYPES)) {
        split[type][period] = found[type] && { ...found[type], date: found.date, revenueDate: found.revenueDate };
      }
    }
    const { daily, '48h': two } = reports;
    return {
      periods: {
        daily: daily && addsUp(daily) ? { ...daily.total, date: daily.date, revenueDate: daily.revenueDate } : null,
        // Overview has 48-hour views only, so subs and revenue use the last two full days.
        '48h': { views: views48, subs: two?.total.subs, revenue: two?.total.revenue },
        '28d': days28,
        month,
        lifetime
      },
      split,
      totalSubs,
      channel: owner,
      readAt: Date.now()
    };
  }

  return Object.freeze({ isOverview, isClassic, channelId, overviewUrl, reportUrl, menuChip,
    readReportPage, readOverviewPage, combine });
};

const FlexReader = createReader(window);
