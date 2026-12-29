/**
 * Copyright (c) 2026 tbaur
 *
 * Licensed under the Apache License, Version 2.0
 * See LICENSE file for full license text
 */

import { planFor } from '../../../src/readings/plan'
import { qualityCause } from '../../../src/readings/quality'
import { formatAgo, formatDuration, ReadingReporter, type ReportInput } from '../../../src/readings/report'
import type { NormalizedReading } from '../../../src/types'

const MINUTE = 60_000
const T0 = Date.parse('2026-01-01T12:00:00Z')
const PLUS = planFor(['radonShortTermAvg', 'radonLongTermAvg', 'co2', 'voc', 'pm25', 'temp', 'humidity', 'pressure'])
const WAVE = planFor(['co2', 'voc', 'temp', 'humidity'])

function input(reading: Partial<NormalizedReading>, options: Partial<ReportInput> = {}): ReportInput {
  return {
    serialNumber: 'SERIAL-0001',
    name: 'Zone One',
    plan: PLUS,
    reading: { active: true, recordedAt: T0, ...reading },
    co2AlertPpm: 1000,
    pollIntervalMs: 5 * MINUTE,
    now: (reading.recordedAt ?? T0) + 2 * MINUTE,
    ...options,
  }
}

const BASE: Partial<NormalizedReading> = {
  radonShortBq: 45,
  radonLongBq: 38,
  co2Ppm: 612,
  vocPpb: 104,
  pm25Micrograms: 3,
  temperatureC: 20.94,
  humidityPercent: 41,
  pressureHpa: 1003.4,
  batteryPercent: 87,
}

describe('ReadingReporter', () => {
  it('writes the full summary for the first sample, marked initial', () => {
    const result = new ReadingReporter().observe(input(BASE))

    expect(result.sample).toBe('new')
    expect(result.lines).toEqual([
      'Zone One: Radon 45 Bq/m³, Radon long 38 Bq/m³, CO2 612 ppm, VOC 104 ppb, PM2.5 3 µg/m³, 20.9°C, 41%, 1003 hPa, Air good, Battery 87%, sampled 2 min ago (initial)',
    ])
  })

  it('marks only the first summary initial', () => {
    const reporter = new ReadingReporter()
    reporter.observe(input(BASE))

    const changed = reporter.observe(input({ ...BASE, recordedAt: T0 + 5 * MINUTE, co2Ppm: 845 }))
    reporter.observe(input(BASE, { now: T0 + 47 * MINUTE, reading: { active: true, recordedAt: T0 + 5 * MINUTE } }))
    const resumed = reporter.observe(input({ ...BASE, recordedAt: T0 + 85 * MINUTE }))

    expect(changed.lines[0]).toMatch(/sampled 2 min ago$/)
    expect(resumed.lines[1]).toMatch(/sampled 2 min ago$/)
  })

  it('writes nothing when a poll returns the same sample again', () => {
    const reporter = new ReadingReporter()
    reporter.observe(input(BASE))

    const again = reporter.observe(input(BASE, { now: T0 + 7 * MINUTE }))

    expect(again).toEqual({ lines: [], sample: 'unchanged' })
  })

  it('writes nothing for a new sample with the same readings', () => {
    const reporter = new ReadingReporter()
    reporter.observe(input(BASE))

    const same = reporter.observe(input({ ...BASE, recordedAt: T0 + 10 * MINUTE, temperatureC: 20.91, pressureHpa: 1003.2 }))
    const batteryOnly = reporter.observe(input({ ...BASE, recordedAt: T0 + 20 * MINUTE, batteryPercent: 86 }))
    const changed = reporter.observe(input({ ...BASE, recordedAt: T0 + 30 * MINUTE, humidityPercent: 44 }))

    expect(same).toEqual({ lines: [], sample: 'new' })
    expect(batteryOnly).toEqual({ lines: [], sample: 'new' })
    expect(changed.lines).toEqual([expect.stringContaining('41 → 44%')])
  })

  it('writes nothing for small moves, and logs drift once it adds up', () => {
    const reporter = new ReadingReporter()
    reporter.observe(input(BASE))
    const at = (minutes: number, reading: Partial<NormalizedReading>) =>
      reporter.observe(input({ ...BASE, recordedAt: T0 + minutes * MINUTE, ...reading })).lines

    expect(at(10, { temperatureC: 21.1, co2Ppm: 640, vocPpb: 120, pm25Micrograms: 9, humidityPercent: 43 })).toEqual([])
    expect(at(20, { temperatureC: 21.3, humidityPercent: 43 })).toEqual([])
    const drift = at(30, { temperatureC: 21.5, humidityPercent: 43 })

    expect(drift).toHaveLength(1)
    expect(drift[0]).toContain('20.9 → 21.5°C, 43%')
    expect(at(40, { temperatureC: 21.6, humidityPercent: 44 })).toEqual(['Zone One: Radon 45 Bq/m³, Radon long 38 Bq/m³, CO2 612 ppm, VOC 104 ppb, PM2.5 3 µg/m³, 21.6°C, 41 → 44%, 1003 hPa, Air good, Battery 87%, sampled 2 min ago'])
  })

  it('grows the light step with the level', () => {
    const plan = planFor(['light'])
    const reporter = new ReadingReporter()
    reporter.observe(input({ lux: 1000 }, { plan }))
    const at = (minutes: number, lux: number) => reporter.observe(input({ recordedAt: T0 + minutes * MINUTE, lux }, { plan })).lines

    expect(at(10, 1400)).toEqual([])
    expect(at(20, 1500)).toEqual(['Zone One: Light 1000 → 1500 lx, sampled 2 min ago'])
    expect(at(30, 1590)).toEqual([])
    expect(at(40, 1600)).toEqual([])
    expect(at(50, 40)).toEqual(['Zone One: Light 1500 → 40 lx, sampled 2 min ago'])
  })

  it('shows what changed with an arrow', () => {
    const reporter = new ReadingReporter()
    reporter.observe(input(BASE))

    const next = reporter.observe(input({ ...BASE, recordedAt: T0 + 5 * MINUTE, co2Ppm: 845 }))

    expect(next.lines[0]).toContain('CO2 612 → 845 ppm, VOC 104 ppb')
  })

  it('says when the air quality level changes and what caused it', () => {
    const reporter = new ReadingReporter()
    reporter.observe(input(BASE))

    const next = reporter.observe(input({ ...BASE, recordedAt: T0 + 5 * MINUTE, radonShortBq: 160 }))

    expect(next.lines).toContain('Zone One: Air good → poor (radon 160 Bq/m³)')
  })

  it('says once when CO2 crosses the alert level and once when it drops back', () => {
    const reporter = new ReadingReporter()
    reporter.observe(input(BASE))

    const high = reporter.observe(input({ ...BASE, recordedAt: T0 + 5 * MINUTE, co2Ppm: 1040 }))
    const stillHigh = reporter.observe(input({ ...BASE, recordedAt: T0 + 10 * MINUTE, co2Ppm: 1100 }))
    const low = reporter.observe(input({ ...BASE, recordedAt: T0 + 15 * MINUTE, co2Ppm: 820 }))

    expect(high.lines).toContain('Zone One: CO2 at or above 1000 ppm (1040)')
    expect(stillHigh.lines.some((line) => line.includes('CO2 at or above'))).toBe(false)
    expect(low.lines).toContain('Zone One: CO2 back below 1000 ppm (820)')
  })

  it('says once when the battery is low and once when it recovers', () => {
    const reporter = new ReadingReporter()
    reporter.observe(input(BASE))

    const low = reporter.observe(input({ ...BASE, recordedAt: T0 + 5 * MINUTE, batteryPercent: 9 }))
    const stillLow = reporter.observe(input({ ...BASE, recordedAt: T0 + 10 * MINUTE, batteryPercent: 8 }))
    const ok = reporter.observe(input({ ...BASE, recordedAt: T0 + 15 * MINUTE, batteryPercent: 100 }))

    expect(low.lines).toContain('Zone One: battery low (9%)')
    expect(stillLow.lines.some((line) => line.includes('battery'))).toBe(false)
    expect(ok.lines).toContain('Zone One: battery ok (100%)')
  })

  it('writes a battery line for each 5 point drop', () => {
    const reporter = new ReadingReporter()
    reporter.observe(input(BASE))
    const at = (minutes: number, batteryPercent: number) =>
      reporter.observe(input({ ...BASE, recordedAt: T0 + minutes * MINUTE, batteryPercent })).lines

    expect(at(10, 83)).toEqual([])
    expect(at(20, 82)).toEqual(['Zone One: battery 87 → 82%'])
    expect(at(30, 83)).toEqual([])
    expect(at(40, 78)).toEqual(['Zone One: battery 83 → 78%'])
    expect(at(50, 100)).toEqual([])
    expect(at(60, 95)).toEqual(['Zone One: battery 100 → 95%'])
  })

  it('writes a battery line for each 2 point drop below 20%', () => {
    const reporter = new ReadingReporter()
    reporter.observe(input({ ...BASE, batteryPercent: 22 }))
    const at = (minutes: number, batteryPercent: number) =>
      reporter.observe(input({ ...BASE, recordedAt: T0 + minutes * MINUTE, batteryPercent })).lines

    expect(at(10, 19)).toEqual(['Zone One: battery 22 → 19%'])
    expect(at(20, 18)).toEqual([])
    expect(at(30, 17)).toEqual(['Zone One: battery 19 → 17%'])
    expect(at(40, 15)).toEqual(['Zone One: battery 17 → 15%'])
  })

  it('says once when samples fall behind, then when a new one arrives', () => {
    const reporter = new ReadingReporter()
    reporter.observe(input(BASE))

    const onTime = reporter.observe(input(BASE, { now: T0 + 9 * MINUTE }))
    const late = reporter.observe(input(BASE, { now: T0 + 47 * MINUTE }))
    const stillLate = reporter.observe(input(BASE, { now: T0 + 52 * MINUTE }))
    const back = reporter.observe(input({ ...BASE, recordedAt: T0 + 85 * MINUTE }))

    expect(onTime.lines).toEqual([])
    expect(late.lines).toEqual(['Zone One: sample is 47 min old'])
    expect(stillLate.lines).toEqual([])
    expect(back.lines[0]).toBe('Zone One: new sample after 1 h 25 min')
    expect(back.lines[1]).toContain('Zone One: Radon 45 Bq/m³')
  })

  it('waits longer before calling a slow monitor late', () => {
    const reporter = new ReadingReporter()
    reporter.observe(input(BASE))
    reporter.observe(input({ ...BASE, recordedAt: T0 + 60 * MINUTE }))

    const atNinety = reporter.observe(input(BASE, { now: T0 + 150 * MINUTE, reading: { active: true, recordedAt: T0 + 60 * MINUTE } }))

    expect(atNinety.lines).toEqual([])
  })

  it('compares an air quality change with the last known level across a sample without radon', () => {
    const reporter = new ReadingReporter()
    reporter.observe(input(BASE))
    const empty = reporter.observe(input({ ...BASE, recordedAt: T0 + 5 * MINUTE, radonShortBq: undefined, radonLongBq: undefined }))
    const poor = reporter.observe(input({ ...BASE, recordedAt: T0 + 10 * MINUTE, radonShortBq: 160 }))

    expect(empty.lines.some((line) => line.includes('Air good →'))).toBe(false)
    expect(poor.lines).toContain('Zone One: Air good → poor (radon 160 Bq/m³)')
  })

  it('logs the first known level after samples that could not set one', () => {
    const reporter = new ReadingReporter()
    reporter.observe(input({ temperatureC: 20 }, { plan: WAVE }))
    const known = reporter.observe(input({ recordedAt: T0 + 5 * MINUTE, co2Ppm: 1200 }, { plan: WAVE }))

    expect(known.lines).toContain('Zone One: Air unknown → poor (CO2 1200 ppm)')
  })

  it('keeps the usual sample gap after a late stretch', () => {
    const reporter = new ReadingReporter()
    reporter.observe(input(BASE))
    reporter.observe(input({ ...BASE, recordedAt: T0 + 5 * MINUTE }))
    reporter.observe(input(BASE, { now: T0 + 25 * MINUTE, reading: { active: true, recordedAt: T0 + 5 * MINUTE } }))
    reporter.observe(input({ ...BASE, recordedAt: T0 + 30 * MINUTE }))

    const late = reporter.observe(input(BASE, { now: T0 + 46 * MINUTE, reading: { active: true, recordedAt: T0 + 30 * MINUTE } }))

    expect(late.lines).toEqual(['Zone One: sample is 16 min old'])
  })

  it('forgets a removed monitor', () => {
    const reporter = new ReadingReporter()
    reporter.observe(input(BASE))
    reporter.forget('SERIAL-0001')

    const again = reporter.observe(input(BASE))
    expect(again.sample).toBe('new')
    expect(again.lines[0]).toMatch(/\(initial\)$/)
  })

  it('ignores a sample with no timestamp', () => {
    const result = new ReadingReporter().observe(input({ ...BASE, recordedAt: undefined }))

    expect(result).toEqual({ lines: [], sample: 'none' })
  })
})

describe('qualityCause', () => {
  it('names the worst reading', () => {
    expect(qualityCause({ active: true, radonShortBq: 160.4 })).toBe('radon 160 Bq/m³')
    expect(qualityCause({ active: true, radonShortBq: 40, pm25Micrograms: 180 })).toBe('PM2.5 180 µg/m³')
    expect(qualityCause({ active: true, co2Ppm: 1200, vocPpb: 300 })).toBe('CO2 1200 ppm')
    expect(qualityCause({ active: true, co2Ppm: 500, vocPpb: 300 })).toBe('VOC 300 ppb')
    expect(qualityCause({ active: true })).toBeUndefined()
  })

  it('reports smoke on a monitor whose radon stays low, and names the particles', () => {
    const clear = { ...BASE, recordedAt: T0 }
    const reporter = new ReadingReporter()
    reporter.observe(input(clear))

    const smoke = reporter.observe(input({ ...clear, recordedAt: T0 + 5 * MINUTE, pm25Micrograms: 180 }))
    expect(smoke.lines).toContain('Zone One: Air good → poor (PM2.5 180 µg/m³)')
  })

  it('names the reading that improved, not a sensor that came back', () => {
    const smoke = { active: true, pm25Micrograms: 180, radonShortBq: undefined }
    const cleared = { active: true, pm25Micrograms: 3, radonShortBq: 120 }
    expect(qualityCause(cleared, smoke)).toBe('PM2.5 3 µg/m³')
  })

  it('names what cleared the air when a sample in between had no level', () => {
    const clean = { ...BASE, radonLongBq: undefined, humidityPercent: 41 }
    const reporter = new ReadingReporter()
    reporter.observe(input({ ...clean, pm25Micrograms: 180 }))
    reporter.observe(input({ ...clean, recordedAt: T0 + 5 * MINUTE, co2Ppm: undefined }))

    const back = reporter.observe(input({ ...clean, recordedAt: T0 + 10 * MINUTE }))
    expect(back.lines).toContain('Zone One: Air poor → good (PM2.5 3 µg/m³)')
  })

  it('names the sensor that changed band when two share the level', () => {
    const before = { active: true, co2Ppm: 900, pm25Micrograms: 30 }

    expect(qualityCause({ active: true, co2Ppm: 900, pm25Micrograms: 15 }, before)).toBe('PM2.5 15 µg/m³')
    expect(qualityCause({ active: true, co2Ppm: 500, vocPpb: 100 }, { active: true, co2Ppm: 500, vocPpb: 2500 })).toBe('VOC 100 ppb')
  })
})

describe('durations', () => {
  it('reads as minutes and hours', () => {
    expect(formatAgo(30_000)).toBe('just now')
    expect(formatAgo(-5 * MINUTE)).toBe('just now')
    expect(formatAgo(4 * MINUTE)).toBe('4 min ago')
    expect(formatDuration(60 * MINUTE)).toBe('1 h')
    expect(formatDuration(85 * MINUTE)).toBe('1 h 25 min')
  })
})
