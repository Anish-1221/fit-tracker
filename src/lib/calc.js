import { CYCLE, DAYS } from '../data/program'

// ---------- units ----------
export const lbToKg = (lb) => lb * 0.45359237
export const kgToLb = (kg) => kg / 0.45359237
export const ftInToCm = (ft, inch) => (ft * 12 + inch) * 2.54
export const cmToIn = (cm) => cm / 2.54

// ---------- dates ----------
export const todayKey = () => toKey(new Date())
export function toKey(d) {
  const y = d.getFullYear(), m = String(d.getMonth() + 1).padStart(2, '0'), day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}
export const fromKey = (k) => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d) }
export const addDays = (k, n) => { const d = fromKey(k); d.setDate(d.getDate() + n); return toKey(d) }
export const diffDays = (a, b) => Math.round((fromKey(b) - fromKey(a)) / 86400000)
// ISO-ish week key: Monday start
export function weekKey(k) {
  const d = fromKey(k); const dow = (d.getDay() + 6) % 7; d.setDate(d.getDate() - dow); return toKey(d)
}
export const fmtDate = (k, opts = { month: 'short', day: 'numeric' }) => fromKey(k).toLocaleDateString(undefined, opts)

// ---------- body composition ----------
// Mifflin-St Jeor (1990). Weight kg, height cm, age years.
export function bmr({ weightKg, heightCm, age, sex }) {
  const base = 10 * weightKg + 6.25 * heightCm - 5 * age
  return sex === 'female' ? base - 161 : base + 5
}

export const ACTIVITY = [
  { key: 'sedentary', label: 'Desk job, little walking', mult: 1.2 },
  { key: 'light', label: 'Light: on feet some of the day', mult: 1.375 },
  { key: 'moderate', label: 'Moderate: active most days', mult: 1.55 },
  { key: 'very', label: 'Very active: physical job or lots of sport', mult: 1.725 },
]

// US Navy circumference method (Hodgdon and Beckett 1984). Inputs in cm.
export function navyBodyFat({ sex, heightCm, neckCm, waistCm, hipCm }) {
  const h = cmToIn(heightCm), n = cmToIn(neckCm), w = cmToIn(waistCm)
  if (!(h > 0 && n > 0 && w > n)) return null
  if (sex === 'female') {
    const hp = cmToIn(hipCm || 0)
    if (!(hp > 0)) return null
    return 163.205 * Math.log10(w + hp - n) - 97.684 * Math.log10(h) - 78.387
  }
  return 86.01 * Math.log10(w - n) - 70.041 * Math.log10(h) + 36.76
}

// ---------- targets ----------
// Loss rate follows Helms, Aragon and Fitschen 2014 (JISSN 11:20):
// 0.5-1% of bodyweight per week maximises muscle retention. We pick a rate
// inside that band based on how far you are from goal body fat, so the deficit
// is larger when there is more fat to lose and gentler near the goal.
export function lossRate(bfGap) {
  if (bfGap <= 0) return 0
  if (bfGap <= 3) return 0.005
  if (bfGap <= 6) return 0.006
  if (bfGap <= 10) return 0.0075
  return 0.009
}

export function computeTargets(p) {
  if (!p || !p.weightKg || !p.heightCm || !p.age) return null
  const bfNow = p.bodyFat ?? null
  const goalBf = p.goalBodyFat ?? null
  const BMR = bmr(p)
  const act = ACTIVITY.find((a) => a.key === p.activity) || ACTIVITY[1]
  const TDEE = BMR * act.mult
  // The activity multiplier already includes regular exercise, so adding a
  // separate lifting allowance double-counted it. Days before FORMULA_V2 keep
  // the old +150 so past streak days are not rescored.
  const training = p.trainingKcal ?? 0
  const maintenance = Math.round(TDEE + training)

  const lbm = bfNow != null ? p.weightKg * (1 - bfNow / 100) : p.weightKg * 0.8
  const gap = bfNow != null && goalBf != null ? bfNow - goalBf : 0
  const rate = lossRate(gap)
  // 1 kg of fat tissue is about 7700 kcal.
  let deficit = Math.round((rate * p.weightKg * 7700) / 7)
  // Cap at 25% of maintenance so training quality holds, and never below BMR.
  deficit = Math.min(deficit, Math.round(maintenance * 0.25))
  let calories = maintenance - deficit
  calories = Math.max(calories, Math.round(BMR))
  const formulaCalories = calories
  // A custom target (set from the Nutrition tab) replaces the formula number.
  const custom = p.calorieTarget ? Math.round(+p.calorieTarget) : null
  if (custom) { calories = custom; deficit = maintenance - calories }

  // Protein: Helms 2014 recommends 2.3-3.1 g/kg of lean mass in a deficit;
  // Morton 2018 found gains plateau around 1.6-2.2 g/kg bodyweight when not
  // dieting. We use 2.5 g/kg lean mass, floored at 1.8 g/kg bodyweight.
  const protein = Math.round(Math.max(2.5 * lbm, 1.8 * p.weightKg))
  // Fat at 25% of calories (within the 15-30% band), carbs fill the rest.
  const fat = Math.round((calories * 0.25) / 9)
  const carbs = Math.max(0, Math.round((calories - protein * 4 - fat * 9) / 4))

  // Goal weight assumes lean mass is held while fat drops.
  const goalWeight = goalBf != null ? lbm / (1 - goalBf / 100) : null
  const weeklyLossKg = rate * p.weightKg
  const weeksToGoal = goalWeight && weeklyLossKg > 0 ? Math.ceil((p.weightKg - goalWeight) / weeklyLossKg) : null

  return {
    BMR: Math.round(BMR), TDEE: Math.round(TDEE), maintenance, deficit, calories, formulaCalories, custom,
    protein, fat, carbs, lbm, bfNow, goalBf, gap, rate, goalWeight, weeksToGoal,
    steps: p.stepsOverride ? +p.stepsOverride : stepTarget(gap),
    absDaySteps: p.stepsOverride ? +p.stepsOverride : stepTarget(gap) + 2000,
    calorieWindow: 100, // within +-100 kcal counts as on target
  }
}

// Step target: Paluch et al. 2022 (Lancet Public Health) found benefits for
// adults under 60 plateau around 8,000-10,000 steps, so the default stays in
// that band with only a small nudge when far from goal. The deficit does the
// fat loss; steps support it. A target that adds stress subtracts more than
// the extra burn adds. Overridable in the profile.
export function stepTarget(gap) {
  if (gap <= 3) return 9000
  if (gap <= 8) return 10000
  return 11000
}

// ---------- cycle ----------
// Walk forward from the cycle start. Rest days are consumed by the calendar.
// A workout slot is consumed only when a session was logged on that date or
// the date was explicitly skipped. A missed day pauses the cycle so the
// missed session shows the next day and the rest days shift with it.
export function buildSchedule(state, untilKey) {
  const start = state.cycle?.startDate
  if (!start) return { byDate: {}, todaySlot: null, index: 0 }
  if (state.cycle?.mode === 'fixed') return buildFixedSchedule(state, untilKey)
  const skipped = new Set(state.cycle?.skipped || [])
  const byDate = {}
  let i = state.cycle?.startIndex || 0
  const end = untilKey || todayKey()
  let d = start
  const last = diffDays(start, end) >= 0 ? end : start
  while (diffDays(d, last) >= 0) {
    const slot = CYCLE[i % CYCLE.length]
    const logged = state.workouts?.[d]
    if (slot === 'rest') {
      if (logged) { byDate[d] = { slot: logged.day, status: 'done', extra: true } } else byDate[d] = { slot, status: 'rest' }
      i++
    } else if (logged) {
      byDate[d] = { slot: logged.day, status: 'done' }; i++
    } else if (skipped.has(d)) {
      byDate[d] = { slot, status: 'skipped' }; i++
    } else if (d !== last) {
      byDate[d] = { slot, status: 'missed' }
    } else {
      byDate[d] = { slot, status: 'planned' }
    }
    d = addDays(d, 1)
  }
  const todaySlot = byDate[last]?.slot || CYCLE[i % CYCLE.length]
  // Preview the next 7 days assuming everything is done on time.
  const upcoming = []
  const st = byDate[last]?.status
  let j = st === 'planned' || st === 'missed' ? i + 1 : i
  let dd = addDays(last, 1)
  for (let n = 0; n < 7; n++) {
    upcoming.push({ date: dd, slot: CYCLE[j % CYCLE.length] })
    j++; dd = addDays(dd, 1)
  }
  return { byDate, todaySlot, index: i, upcoming }
}

// Fixed weekly mode: each calendar day has its slot, forever. A missed
// session stays missed (log it later on any day via the session picker);
// nothing shifts.
// A missed session done again within this many days counts for the day it
// was scheduled (fixed weekly mode only).
export const MAKEUP_DAYS = 2

function buildFixedSchedule(state, untilKey) {
  const start = state.cycle.startDate
  const si = state.cycle.startIndex || 0
  const skipped = new Set(state.cycle?.skipped || [])
  const byDate = {}
  const end = untilKey || todayKey()
  const last = diffDays(start, end) >= 0 ? end : start
  // Every logged session is credited to exactly one scheduled day:
  // 1. its own day, if that day was scheduled for the same session;
  // 2. otherwise the earliest missed day scheduled for that same session up to
  //    MAKEUP_DAYS earlier (a make-up: e.g. Friday's Upper 2 done on Saturday);
  // 3. otherwise its own day if that was a lifting day (a swapped session), or
  //    an extra session on a rest day.
  const slotOf = (k) => CYCLE[(si + diffDays(start, k)) % CYCLE.length]
  const dates = []
  for (let d = start; diffDays(d, last) >= 0; d = addDays(d, 1)) dates.push(d)
  const logs = dates.filter((k) => state.workouts?.[k])
  const creditFor = {} // scheduled day -> day it was actually done
  const used = new Set()
  logs.forEach((k) => { if (slotOf(k) === state.workouts[k].day) { creditFor[k] = k; used.add(k) } })
  logs.forEach((k) => {
    if (used.has(k)) return
    const day = state.workouts[k].day
    for (let n = MAKEUP_DAYS; n >= 1; n--) {
      const m = addDays(k, -n)
      if (m < start || creditFor[m] || skipped.has(m) || slotOf(m) !== day) continue
      creditFor[m] = k; used.add(k); break
    }
  })
  logs.forEach((k) => { if (!used.has(k) && slotOf(k) !== 'rest' && !creditFor[k]) { creditFor[k] = k; used.add(k) } })
  for (const d of dates) {
    const slot = slotOf(d)
    const logged = state.workouts?.[d]
    if (creditFor[d]) {
      const by = creditFor[d]
      byDate[d] = { slot: state.workouts[by].day, status: 'done', ...(by !== d ? { madeUpOn: by } : {}) }
    } else if (slot === 'rest') {
      if (logged && !used.has(d)) byDate[d] = { slot: logged.day, status: 'done', extra: true }
      else byDate[d] = { slot, status: 'rest', ...(logged ? { makeUpFor: Object.keys(creditFor).find((m) => creditFor[m] === d) } : {}) }
    } else if (skipped.has(d)) byDate[d] = { slot, status: 'skipped' }
    else if (d !== last) byDate[d] = { slot, status: 'missed', ...(logged ? { makeUpFor: Object.keys(creditFor).find((m) => creditFor[m] === d) } : {}) }
    else byDate[d] = { slot, status: 'planned' }
  }
  const upcoming = []
  let dd = addDays(last, 1)
  for (let n = 0; n < 7; n++) { upcoming.push({ date: dd, slot: CYCLE[(si + diffDays(start, dd)) % CYCLE.length] }); dd = addDays(dd, 1) }
  return { byDate, todaySlot: byDate[last]?.slot, index: si + diffDays(start, last), upcoming }
}

export const dayLabel = (slot) => DAYS[slot]?.label || slot

// Hair habits done on a weekly target rather than daily (see Hair tab).
export const HAIR_FLEX = ['rosemary']

// The hair habits that were active on a given day. Changing the routine adds
// a phase starting that day, so earlier days keep the habits they were
// actually done under and are never rescored.
export function hairHabitsAt(hair, dateKey) {
  const phases = hair?.phases
  if (!phases?.length) return hair?.habits || {}
  let cur = null
  for (const p of phases) if (p.from <= dateKey) cur = p
  return (cur || phases[0]).habits || {}
}

// Change the current habit set, recording it as a phase from a date (today
// by default). Phases starting on or after that date are replaced.
export function setHairHabits(hair, habits, from = todayKey()) {
  let phases = hair.phases?.length ? [...hair.phases] : [{ from: hair.startDate, habits: hair.habits || {} }]
  const keep = phases.filter((p) => p.from < from)
  phases = keep.length ? [...keep, { from, habits }] : [{ from: phases[0].from < from ? phases[0].from : from, habits }]
  return { ...hair, habits, phases }
}

// ---------- aggregation ----------
export function weeklyAverages(daily) {
  const weeks = {}
  Object.entries(daily || {}).forEach(([k, v]) => {
    const w = weekKey(k)
    weeks[w] ||= { week: w, weight: [], calories: [], protein: [], steps: [] }
    if (v.weight) weeks[w].weight.push(+v.weight)
    if (v.calories) weeks[w].calories.push(+v.calories)
    if (v.protein) weeks[w].protein.push(+v.protein)
    if (v.steps) weeks[w].steps.push(+v.steps)
  })
  const avg = (a) => (a.length ? +(a.reduce((x, y) => x + y, 0) / a.length).toFixed(1) : null)
  return Object.values(weeks)
    .sort((a, b) => (a.week < b.week ? -1 : 1))
    .map((w) => ({ week: w.week, weight: avg(w.weight), calories: avg(w.calories), protein: avg(w.protein), steps: avg(w.steps), days: Math.max(w.weight.length, w.calories.length) }))
}

// Epley estimated one-rep max, used only as a progression index.
export const e1rm = (w, r) => (w && r ? Math.round(w * (1 + r / 30)) : 0)

// Targets as they stood on a given date: weight average and body fat use only
// entries up to that date, so past days keep the goals they were lived under.
export function computeTargetsAt(state, dateKey) {
  if (!state.profile) return null
  const dailyUpTo = Object.fromEntries(Object.entries(state.daily || {}).filter(([k]) => k <= dateKey))
  const weeks = weeklyAverages(dailyUpTo).filter((w) => w.weight != null)
  const latestWeight = weeks.length ? weeks[weeks.length - 1].weight : state.profile.weightKg
  const ms = Object.keys(state.measurements || {}).filter((k) => k <= dateKey && state.measurements[k].bodyfat != null).sort()
  const latestBf = ms.length ? state.measurements[ms[ms.length - 1]].bodyfat : state.profile.bodyFat
  const base = { ...state.profile, weightKg: latestWeight || state.profile.weightKg, bodyFat: latestBf, trainingKcal: dateKey < FORMULA_V2 ? 150 : 0 }
  const entry = calorieEntryAt(state.profile, dateKey)
  if (entry?.auto) {
    const a = autoTargetAt(state, entry, dateKey)
    return { ...computeTargets({ ...base, calorieTarget: a.kcal }), auto: a }
  }
  return computeTargets({ ...base, calorieTarget: entry?.kcal ?? null })
}
export const FORMULA_V2 = '2026-12-09'

// Calorie targets are stored with the date they start, so changing the target
// never rescores earlier days. Each entry is a fixed number, back to the
// formula (kcal null), or auto-adjust starting from a number (auto: true).
export function calorieEntryAt(profile, dateKey) {
  let cur = null
  for (const c of [...(profile?.calorieHistory || [])].sort((a, b) => (a.from < b.from ? -1 : 1))) if (c.from <= dateKey) cur = c
  return cur
}
export const calorieTargetAt = (profile, dateKey) => calorieEntryAt(profile, dateKey)?.kcal ?? null
export function setCalorieTarget(profile, kcal, from = todayKey(), auto = false) {
  const hist = (profile.calorieHistory || []).filter((c) => c.from < from)
  return { ...profile, calorieHistory: [...hist, { from, kcal: kcal ? Math.round(kcal) : null, ...(auto && kcal ? { auto: true } : {}) }] }
}

// Auto-adjust: every 14 days from the start, compare the current target with
// what the logs say is needed: measured maintenance minus a deficit for about
// 0.5% of bodyweight a week (less when close to goal). Move toward it by at
// most 100 kcal per review, never below BMR and never above formula
// maintenance. Each review uses only data from before it, so earlier days keep the
// target they had. Too little data (under 14 calorie logs or 10 weigh-ins in
// the 4 weeks before a review) leaves the target unchanged.
export const AUTO_STEP_DAYS = 14
export const AUTO_MAX_STEP = 100
export function autoTargetAt(state, entry, dateKey) {
  const p = state.profile
  let kcal = entry.kcal
  const reviews = []
  for (let c = addDays(entry.from, AUTO_STEP_DAYS); c <= dateKey; c = addDays(c, AUTO_STEP_DAYS)) {
    const mm = measuredMaintenance(state.daily, addDays(c, -1))
    if (!mm) { reviews.push({ date: c, from: kcal, to: kcal, reason: 'not enough logs' }); continue }
    const w = mm.trend.trendWeight
    const ms = Object.keys(state.measurements || {}).filter((k) => k < c && state.measurements[k].bodyfat != null).sort()
    const bf = ms.length ? state.measurements[ms[ms.length - 1]].bodyfat : p.bodyFat
    const rate = Math.min(lossRate(bf - (p.goalBodyFat ?? bf)), 0.005)
    // Never more than 20% below measured maintenance, and if the last 4 weeks
    // lost faster than 0.75% of bodyweight a week, ease off instead.
    const tooFast = mm.trend.perWeek < -0.0075 * w
    const want = tooFast ? kcal + AUTO_MAX_STEP : Math.max(mm.kcal - (rate * w * 7700) / 7, mm.kcal * 0.8)
    const floor = Math.round(bmr({ ...p, weightKg: w }))
    const ceil = Math.max(computeTargets({ ...p, weightKg: w, bodyFat: bf, trainingKcal: 0 }).maintenance, floor)
    let next = kcal + Math.max(-AUTO_MAX_STEP, Math.min(AUTO_MAX_STEP, want - kcal))
    next = Math.round(Math.min(ceil, Math.max(floor, next)) / 10) * 10
    reviews.push({ date: c, from: kcal, to: next, maintenance: mm.kcal, perWeek: mm.trend.perWeek, want: Math.round(want), tooFast })
    kcal = next
  }
  return { kcal, start: entry.from, startKcal: entry.kcal, reviews, nextReview: addDays(entry.from, AUTO_STEP_DAYS * (reviews.length + 1)) }
}

// ---------- trend from the logs ----------
// Weight trend: least-squares line through every morning weigh-in of the last
// 28 days. A line through four weeks of daily readings is far steadier than
// comparing two single days or two weekly averages (daily weight swings 0.5 to
// 1.5 kg with water and food), yet it still reacts within a month when
// something changes. Needs 10+ weigh-ins spanning 14+ days.
export function weightTrend(daily, untilKey = todayKey(), days = 28) {
  const start = addDays(untilKey, -(days - 1))
  const pts = Object.entries(daily || {})
    .filter(([k, v]) => k >= start && k <= untilKey && +v.weight > 0)
    .map(([k, v]) => ({ x: diffDays(start, k), y: +v.weight }))
  if (pts.length < 10) return null
  const xs = pts.map((p) => p.x)
  const span = Math.max(...xs) - Math.min(...xs)
  if (span < 14) return null
  const k = slope(pts)
  if (k == null) return null
  const mx = xs.reduce((a, b) => a + b, 0) / pts.length
  const my = pts.reduce((a, p) => a + p.y, 0) / pts.length
  const trendWeight = my + k * (diffDays(start, untilKey) - mx)
  return { perWeek: k * 7, perDay: k, trendWeight, n: pts.length, span, from: start, to: untilKey, days }
}

// Maintenance measured from the logs (energy balance): average logged intake
// minus the energy in the weight change. Losing 0.3 kg/week on 1,750 kcal
// means you burn about 1,750 + 0.3 x 7700 / 7 = 2,080. This captures your real
// activity and any consistent logging gap, which a formula cannot. Needs the
// weight trend plus 14+ days of logged calories in the same 28 days.
export function measuredMaintenance(daily, untilKey = todayKey(), days = 28) {
  const t = weightTrend(daily, untilKey, days)
  if (!t) return null
  const cals = Object.entries(daily || {}).filter(([k, v]) => k >= t.from && k <= untilKey && +v.calories > 0).map(([, v]) => +v.calories)
  if (cals.length < 14) return null
  const avgIntake = cals.reduce((a, b) => a + b, 0) / cals.length
  return { kcal: Math.round(avgIntake - t.perDay * 7700), avgIntake: Math.round(avgIntake), logs: cals.length, trend: t }
}

// Time to goal. Uses the actual 28-day trend when you are losing; if the trend
// is flat or rising, falls back to what the current calorie target should do
// against your measured maintenance, and says so.
export function goalProjection(state, targets, today = todayKey()) {
  if (!targets?.goalWeight) return null
  const goal = targets.goalWeight
  const t = weightTrend(state.daily, today)
  const mm = measuredMaintenance(state.daily, today)
  const out = { goal, trend: t, maintenance: mm }
  if (t && t.trendWeight <= goal) return { ...out, reached: true }
  if (t && t.perWeek <= -0.05) {
    const weeks = (t.trendWeight - goal) / -t.perWeek
    return { ...out, basis: 'trend', perWeek: t.perWeek, weeks: Math.ceil(weeks), date: addDays(today, Math.round(weeks * 7)) }
  }
  if (mm) {
    const perWeek = -((mm.kcal - targets.calories) * 7) / 7700
    if (perWeek <= -0.05) {
      const from = t ? t.trendWeight : null
      const weeks = from != null ? (from - goal) / -perWeek : null
      if (weeks != null) return { ...out, basis: 'plan', perWeek, weeks: Math.ceil(weeks), date: addDays(today, Math.round(weeks * 7)) }
    }
    return { ...out, basis: 'stalled', perWeek: t?.perWeek ?? null }
  }
  return { ...out, basis: t ? 'stalled' : 'none', perWeek: t?.perWeek ?? null }
}

// Day score for the calendar, judged against that day's own targets.
export function dayScore(state, dateKey, schedule) {
  const targets = computeTargetsAt(state, dateKey)
  const sched = schedule.byDate[dateKey]
  const daily = state.daily?.[dateKey] || {}
  const checks = []
  if (sched && sched.status !== 'rest') {
    checks.push({ key: 'workout', ok: sched.status === 'done' })
  }
  if (targets) {
    if (daily.calories) checks.push({ key: 'calories', ok: Math.abs(+daily.calories - targets.calories) <= targets.calorieWindow || +daily.calories < targets.calories })
    else checks.push({ key: 'calories', ok: false, empty: true })
    if (daily.protein) checks.push({ key: 'protein', ok: +daily.protein >= targets.protein })
    else checks.push({ key: 'protein', ok: false, empty: true })
    const stepGoal = sched?.slot === 'abs' ? targets.absDaySteps : targets.steps
    if (daily.steps) checks.push({ key: 'steps', ok: +daily.steps >= stepGoal })
    else checks.push({ key: 'steps', ok: false, empty: true })
  }
  const hair = state.hair
  if (hair?.startDate && hair.inStreak && dateKey >= hair.startDate) {
    const habits = hairHabitsAt(hair, dateKey)
    const enabled = Object.keys(habits).filter((k) => habits[k])
    if (enabled.length) {
      const log = hair.log?.[dateKey] || {}
      const proteinOk = targets && daily.protein ? +daily.protein >= targets.protein : null
      // Habits with a weekly (not daily) target don't block a day from counting.
      const dailyHabits = enabled.filter((k) => !HAIR_FLEX.includes(k))
      const done = (k) => (k === 'protein' && proteinOk != null ? proteinOk : !!log[k])
      const doneN = dailyHabits.filter(done).length
      checks.push({ key: 'hair', ok: dailyHabits.length > 0 && doneN === dailyHabits.length, empty: enabled.filter(done).length === 0 })
    }
  }
  const hits = checks.filter((c) => c.ok).length
  const logged = checks.some((c) => !c.empty) || !!state.workouts?.[dateKey]
  let level = 0
  if (logged) {
    if (checks.length && hits === checks.length) level = 3
    else if (hits >= Math.ceil(checks.length / 2)) level = 2
    else level = 1
  }
  return { level, hits, total: checks.length, checks, targets }
}

export function streak(state, schedule) {
  let n = 0
  let d = todayKey()
  // today counts if already full; otherwise start from yesterday
  if (dayScore(state, d, schedule).level < 2) d = addDays(d, -1)
  while (n < 400) {
    const s = dayScore(state, d, schedule)
    if (s.level >= 2) { n++; d = addDays(d, -1) } else break
  }
  return n
}

// ---------- physique analysis ----------
// Reference proportions (Reeves, "Building the Classic Physique"): arm 2.52x
// wrist, calf 1.92x ankle, thigh 1.75x knee; neck, arm and calf roughly equal.
// Chest 6.5x wrist and forearm ~0.80x arm (McCallum, relaxed chest at the
// nipple line). Shoulders 1.618x waist (golden ratio). These are aesthetic conventions, used only to rank which
// group is furthest behind, never as absolute targets.
export const TAPE_NOISE = 1.0 // cm, minimal detectable change for a tape
export const FOCUS_MIN_WEEKS = 8
export const FOCUS_MIN_READINGS = 3

const avgLR = (m, a, b) => (m[a] && m[b] ? (m[a] + m[b]) / 2 : m[a] || m[b] || null)

export function physiqueTargets(bones, m) {
  const t = {}
  if (bones?.wrist) t.arms = 2.52 * bones.wrist
  if (bones?.ankle) t.calves = 1.92 * bones.ankle
  if (bones?.knee) t.thighs = 1.75 * bones.knee
  if (bones?.wrist) t.chest = 6.5 * bones.wrist
  if (m?.waist) t.shoulders = 1.618 * m.waist
  if (t.arms) { t.neck = t.arms; t.forearms = 0.8 * t.arms }
  return t
}

export function physiqueReadings(measurements) {
  return Object.entries(measurements || {})
    .filter(([, v]) => v.physique)
    .sort()
    .map(([k, v]) => ({ date: k, ...v.physique, neck: v.neck, waist: v.waist, hip: v.hip }))
}

export function groupValue(r, g) {
  switch (g) {
    case 'arms': return avgLR(r, 'armL', 'armR')
    case 'forearms': return avgLR(r, 'forearmL', 'forearmR')
    case 'thighs': return avgLR(r, 'thighL', 'thighR')
    case 'calves': return avgLR(r, 'calfL', 'calfR')
    default: return r[g] || null
  }
}

export function analyzePhysique(state, groupsDef) {
  const readings = physiqueReadings(state.measurements)
  const bones = state.profile?.bones
  if (!readings.length) return null
  const latest = readings[readings.length - 1]
  const targets = physiqueTargets(bones, latest)
  const rows = Object.keys(groupsDef).map((g) => {
    const value = groupValue(latest, g)
    const target = targets[g]
    const pct = value && target ? (value / target) * 100 : null
    // trend over the last >= 8 weeks with >= 3 readings
    const cutoff = addDays(latest.date, -7 * FOCUS_MIN_WEEKS)
    const window = readings.filter((r) => groupValue(r, g) != null)
    const baseline = window.find((r) => r.date <= cutoff) || null
    const enough = baseline && window.filter((r) => r.date >= baseline.date).length >= FOCUS_MIN_READINGS
    const change = enough && value != null ? value - groupValue(baseline, g) : null
    const sites = groupsDef[g].sites
    const asym = sites.length === 2 && latest[sites[0]] && latest[sites[1]] ? latest[sites[0]] - latest[sites[1]] : null
    return { group: g, label: groupsDef[g].label, value, target, pct, change, enough, asym, weeks: baseline ? Math.round(diffDays(baseline.date, latest.date) / 7) : 0 }
  })
  const withPct = rows.filter((r) => r.pct != null)
  const median = withPct.length ? [...withPct].sort((a, b) => a.pct - b.pct)[Math.floor(withPct.length / 2)].pct : null
  const flags = []
  rows.forEach((r) => {
    // lagging: clearly behind the rest of the physique relative to its reference
    if (r.pct != null && median != null && median - r.pct >= 5) flags.push({ group: r.group, kind: 'lagging', detail: `${r.pct.toFixed(0)}% of reference vs ${median.toFixed(0)}% median` })
    // stalled: enough data, and no change beyond tape noise while others grew
    if (r.enough && r.change != null && r.change < TAPE_NOISE * 0.5) {
      const othersGrew = rows.some((o) => o.group !== r.group && o.enough && o.change != null && o.change >= TAPE_NOISE)
      if (othersGrew) flags.push({ group: r.group, kind: 'stalled', detail: `${r.change >= 0 ? '+' : ''}${r.change.toFixed(1)} cm in ${r.weeks} weeks while other groups grew` })
    }
    if (r.asym != null && Math.abs(r.asym) > TAPE_NOISE) flags.push({ group: r.group, kind: 'asymmetry', detail: `${r.asym > 0 ? 'left' : 'right'} side is ${Math.abs(r.asym).toFixed(1)} cm bigger` })
  })
  // Priority score per group: how far behind (points below median) plus a
  // bonus for a confirmed stall. Asymmetry alone does not earn a focus block
  // (it is fixed with unilateral work, not more volume). Max two focus groups.
  const score = {}
  rows.forEach((r) => {
    let sc = 0
    if (r.pct != null && median != null && median - r.pct >= 5) sc += median - r.pct
    if (flags.some((f) => f.group === r.group && f.kind === 'stalled')) sc += 6
    if (sc > 0) score[r.group] = sc
  })
  const focus = Object.keys(score).sort((a, b) => score[b] - score[a]).slice(0, 2)
  return { readings, latest, rows, flags, focus, median, bones }
}


// ---------- goal timeline ----------
// Least-squares slope of y against x.
function slope(points) {
  const n = points.length
  if (n < 2) return null
  const mx = points.reduce((a, p) => a + p.x, 0) / n
  const my = points.reduce((a, p) => a + p.y, 0) / n
  const sxx = points.reduce((a, p) => a + (p.x - mx) ** 2, 0)
  if (!sxx) return null
  return points.reduce((a, p) => a + (p.x - mx) * (p.y - my), 0) / sxx
}

// Original date: what the targets predicted on the day the first body-fat
// measurement was saved. Projected dates: extrapolate the actual trend of
// weekly average weight (last 6 logged weeks) and of measured body fat
// (last 6 measurements) to the goal.
export function goalTimeline(state, targets) {
  if (!state.profile || !targets || targets.goalBf == null) return null
  const ms = Object.keys(state.measurements || {}).filter((k) => state.measurements[k].bodyfat != null).sort()
  const today = todayKey()
  const out = { goalWeight: targets.goalWeight, goalBf: targets.goalBf }
  if (ms.length) {
    const t0 = computeTargetsAt(state, ms[0])
    if (t0?.weeksToGoal != null) out.original = { from: ms[0], date: addDays(ms[0], t0.weeksToGoal * 7), rate: t0.rate * t0.lbm / (1 - t0.bfNow / 100) }
  }
  // Weight trend: same 28-day line as the Time to goal stat.
  const tr = weightTrend(state.daily, today)
  if (tr) {
    out.weight = { perWeek: tr.perWeek, n: tr.n, from: tr.from, latest: tr.trendWeight }
    if (tr.perWeek < -0.05 && targets.goalWeight) {
      const left = Math.max(0, tr.trendWeight - targets.goalWeight)
      out.weight.date = addDays(today, Math.round((left / -tr.perWeek) * 7))
    }
  }
  // Body-fat trend
  const bf = ms.slice(-6).map((k) => ({ k, bf: state.measurements[k].bodyfat }))
  if (bf.length >= 3 && diffDays(bf[0].k, bf[bf.length - 1].k) >= 14) {
    const k = slope(bf.map((m) => ({ x: diffDays(bf[0].k, m.k) / 7, y: m.bf })))
    const last = bf[bf.length - 1]
    out.bodyfat = { perWeek: k, from: bf[0].k, latest: last.bf }
    if (k != null && k < -0.05) out.bodyfat.date = addDays(last.k, Math.round(((last.bf - targets.goalBf) / -k) * 7))
  }
  out.today = today
  return out
}
