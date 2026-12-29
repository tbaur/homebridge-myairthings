/**
 * Copyright (c) 2026 tbaur
 *
 * Licensed under the Apache License, Version 2.0
 * See LICENSE file for full license text
 */

import type { CloudClient } from '../../src/api/client'
import { backoffMs, CloudSession } from '../../src/session'
import { THRESHOLDS_BUDGET_RESERVE, THRESHOLDS_PASS_MS, THRESHOLDS_REFRESH_MS, THRESHOLDS_RETRY_MS } from '../../src/settings'
import { AbortedError, AuthError, ConnectionError, HttpStatusError, NoAccountsError, ProtocolError, RateLimitedError } from '../../src/utils/errors'
import type { ListedDevice, PluginLogger, SensorThresholds } from '../../src/types'

const PLUS: ListedDevice = {
  accountId: '00000000-0000-0000-0000-000000000001',
  serialNumber: '2960000001',
  apiSerialNumber: '2960000001',
  name: 'Zone One',
  type: 'VIEW_PLUS',
  sensors: ['radonShortTermAvg', 'co2', 'virusRisk'],
}

function logger(): PluginLogger & { lines: string[] } {
  const lines: string[] = []
  const write = (level: string) => (message: string) => {
    lines.push(`${level} ${message}`)
  }
  return { lines, info: write('info'), warn: write('warn'), error: write('error'), debug: write('debug') }
}

function client(overrides: Partial<CloudClient> = {}): CloudClient & { devices: jest.Mock, samples: jest.Mock } {
  return {
    blockedForMs: () => 0,
    listDevices: jest.fn().mockResolvedValue([PLUS]),
    listSamples: jest.fn().mockResolvedValue({ readings: new Map(), ignored: ['2960000001\ttemp\tk'] }),
    listThresholds: jest.fn().mockResolvedValue([]),
    abort: () => undefined,
    ...overrides,
    devices: undefined as never,
    samples: undefined as never,
  }
}

describe('CloudSession', () => {
  it('publishes a monitor and logs an unmapped sensor once', async () => {
    const log = logger()
    const api = client()
    const session = new CloudSession({ client: api, log, intervalMs: 300_000, now: () => 0 })

    const first = await session.poll()
    await session.poll()

    expect(first.view?.monitors).toHaveLength(1)
    expect(first.view?.listedSerials).toEqual([PLUS.serialNumber])
    expect(first.view?.monitors[0]?.samplePresent).toBe(false)
    expect(first.view?.deviceListFresh).toBe(true)
    expect(first.authFailed).toBe(false)
    expect(first.cloudOffline).toBe(false)
    expect(first.reportSignals).toBe(true)
    expect(log.lines.filter((line) => line.includes('unmapped'))).toHaveLength(1)
    expect(log.lines.filter((line) => line.includes('did not use temp'))).toEqual([
      'info Zone One did not use temp; unit "k" is not converted',
    ])
  })

  it('keeps the monitor list when a later account list has no ids', async () => {
    const log = logger()
    const listDevices = jest.fn()
      .mockResolvedValueOnce([PLUS])
      .mockRejectedValueOnce(new NoAccountsError())
    const session = new CloudSession({
      client: client({ listDevices }),
      log,
      intervalMs: 300_000,
      now: () => 0,
    })

    const first = await session.poll()
    for (let poll = 0; poll < 5; poll += 1) {
      await session.poll()
    }
    const empty = await session.poll()
    const again = await session.poll()

    expect(first.view?.monitors).toHaveLength(1)
    expect(empty.view).toBeUndefined()
    expect(empty.reportSignals).toBe(false)
    expect(empty.unreachable).toBe(false)
    expect(empty.authFailed).toBe(false)
    expect(again.view?.monitors).toHaveLength(1)
    expect(listDevices).toHaveBeenCalledTimes(2)
  })

  it('uses the stored sensors of a monitor that the first list names without them', async () => {
    const session = new CloudSession({
      client: client({ listDevices: jest.fn().mockResolvedValue([{ ...PLUS, sensors: [], sensorsOmitted: true }]) }),
      log: logger(),
      intervalMs: 300_000,
      storedSensors: (serialNumber) => serialNumber === PLUS.serialNumber ? ['temp'] : undefined,
      now: () => 0,
    })

    expect((await session.poll()).view?.monitors.map((monitor) => monitor.sensors)).toEqual([['temp']])
  })

  it('keeps an unmapped sensor name on one log line', async () => {
    const log = logger()
    const session = new CloudSession({
      client: client({
        listDevices: jest.fn().mockResolvedValue([{ ...PLUS, sensors: ['temp', 'bad\nname'] }]),
      }),
      log,
      intervalMs: 300_000,
      now: () => 0,
    })

    await session.poll()
    const line = log.lines.find((entry) => entry.includes('unmapped'))
    expect(line).toBe('info Zone One reports unmapped sensors: bad\uFFFDname')
  })

  it('does not treat a rate limit or a rejected secret as the cloud being offline', async () => {
    const log = logger()
    const listDevices = jest.fn()
      .mockRejectedValueOnce(new RateLimitedError(5_000))
      .mockRejectedValue(new AuthError())
    const session = new CloudSession({
      client: client({ listDevices }),
      log,
      intervalMs: 300_000,
      now: () => 0,
    })

    const limited = await session.poll()
    const rejected = await session.poll()
    await session.poll()
    const stillRejected = await session.poll()

    expect(limited.waitMs).toBe(5_000)
    expect(limited.reportSignals).toBe(false)
    expect(limited.cloudOffline).toBe(false)
    expect(rejected.authFailed).toBe(true)
    expect(rejected.cloudOffline).toBe(false)
    expect(rejected.reportSignals).toBe(true)
    expect(stillRejected.unreachable).toBe(true)
    expect(stillRejected.authFailed).toBe(true)
    expect(stillRejected.cloudOffline).toBe(false)
    expect(stillRejected.waitMs).toBe(30_000)
    expect(log.lines.filter((line) => line.includes('rejected the client credentials'))).toHaveLength(1)
  })

  it('backs off a rejected client to the interval, and no faster than every five minutes', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 20].map((failures) => backoffMs(failures, 3_600_000) / 1000))
      .toEqual([5, 15, 30, 60, 120, 300, 3_600, 3_600])
    expect(backoffMs(7, 60_000)).toBe(300_000)
    expect(backoffMs(0, 60_000)).toBe(5_000)
  })

  it.each([
    ['every sixth poll at the default interval', 5, [1, 1, 1, 1, 1, 1, 2]],
    ['every third poll at 10 minutes', 10, [1, 1, 1, 2, 2, 2, 3]],
    ['every poll at an hour', 60, [1, 2, 3, 4, 5, 6, 7]],
  ])('reads the device list on %s', async (_label, minutes, expected) => {
    let now = 0
    const listDevices = jest.fn().mockResolvedValue([PLUS])
    const session = new CloudSession({ client: client({ listDevices }), log: logger(), intervalMs: minutes * 60_000, now: () => now })

    const reads: number[] = []
    for (let poll = 0; poll < expected.length; poll += 1) {
      await session.poll()
      reads.push(listDevices.mock.calls.length)
      now += minutes * 60_000
    }
    expect(reads).toEqual(expected)
  })

  it('does not fetch the device list again after a failed sample read', async () => {
    const listDevices = jest.fn().mockResolvedValue([PLUS])
    const listSamples = jest.fn().mockRejectedValue(new ConnectionError('down'))
    const session = new CloudSession({
      client: client({ listDevices, listSamples }),
      log: logger(),
      intervalMs: 60_000,
      now: () => 0,
    })

    for (let poll = 0; poll < 6; poll += 1) {
      await session.poll()
    }
    expect(listSamples).toHaveBeenCalledTimes(6)
    expect(listDevices).toHaveBeenCalledTimes(1)
    await session.poll()
    expect(listDevices).toHaveBeenCalledTimes(2)
  })

  it('reports a device list read by a failed poll on the next poll that completes', async () => {
    const listSamples = jest.fn()
      .mockRejectedValueOnce(new ConnectionError('down'))
      .mockResolvedValue({ readings: new Map(), ignored: [] })
    const session = new CloudSession({
      client: client({ listSamples }),
      log: logger(),
      intervalMs: 300_000,
      now: () => 0,
    })

    const failed = await session.poll()
    const completed = await session.poll()
    const later = await session.poll()

    expect(failed.view).toBeUndefined()
    expect(completed.view?.deviceListFresh).toBe(true)
    expect(later.view?.deviceListFresh).toBe(false)
  })

  it('does not call a device list fresh when part of it could not be read', async () => {
    let complete = false
    const session = new CloudSession({
      client: client({ deviceListComplete: () => complete }),
      log: logger(),
      intervalMs: 300_000,
      now: () => 0,
    })

    const partial = await session.poll()
    complete = true
    let last = partial
    for (let poll = 0; poll < 6; poll += 1) {
      last = await session.poll()
    }

    expect(partial.view?.monitors).toHaveLength(1)
    expect(partial.view?.deviceListFresh).toBe(false)
    expect(last.view?.deviceListFresh).toBe(true)
  })

  it('reports the cloud offline after three unreachable polls', async () => {
    const log = logger()
    const session = new CloudSession({
      client: client({ listDevices: jest.fn().mockRejectedValue(new ConnectionError('down')) }),
      log,
      intervalMs: 300_000,
      now: () => 0,
    })

    const first = await session.poll()
    const second = await session.poll()
    const third = await session.poll()

    expect(first.cloudOffline).toBe(false)
    expect(first.authFailed).toBe(false)
    expect(first.reportSignals).toBe(true)
    expect(second.cloudOffline).toBe(false)
    expect(third.cloudOffline).toBe(true)
    expect(third.unreachable).toBe(true)
    expect(third.waitMs).toBe(300_000)
  })

  it('warns once for a duplicate serial and does not treat a bug as an outage', async () => {
    const log = logger()
    const twin = { ...PLUS, name: 'Other' }
    const listDevices = jest.fn().mockResolvedValue([PLUS, twin])
    const listSamples = jest.fn()
      .mockResolvedValueOnce({ readings: new Map(), ignored: [] })
      .mockRejectedValueOnce(new Error('bug'))
    const session = new CloudSession({
      client: client({ listDevices, listSamples }),
      log,
      intervalMs: 300_000,
      now: () => 0,
    })
    const view = await session.poll()
    expect(view.view?.monitors).toHaveLength(1)
    expect(log.lines.some((line) => line.includes('duplicate serial'))).toBe(true)
    const failed = await session.poll()
    expect(failed.reportSignals).toBe(false)
    expect(failed.cloudOffline).toBe(false)
    expect(failed.authFailed).toBe(false)
    expect(log.lines.some((line) => line.includes('poll failed'))).toBe(true)
  })

  it('says when the API is reachable again', async () => {
    const log = logger()
    const listDevices = jest.fn()
      .mockRejectedValueOnce(new ConnectionError('down'))
      .mockResolvedValue([PLUS])
    const session = new CloudSession({
      client: client({ listDevices }),
      log,
      intervalMs: 300_000,
      now: () => 0,
    })

    await session.poll()
    const recovered = await session.poll()

    expect(recovered.view?.monitors).toHaveLength(1)
    expect(log.lines).toContain('info Airthings is reachable again after 1 failed poll')
  })

  it('says how many polls failed and for how long', async () => {
    const log = logger()
    let now = 0
    const listDevices = jest.fn()
      .mockRejectedValueOnce(new ConnectionError('down'))
      .mockRejectedValueOnce(new ConnectionError('down'))
      .mockResolvedValue([PLUS])
    const session = new CloudSession({ client: client({ listDevices }), log, intervalMs: 300_000, now: () => now })

    await session.poll()
    now = 300_000
    await session.poll()
    now = 18 * 60_000
    await session.poll()

    expect(log.lines).toContain('info Airthings is reachable again after 2 failed polls (18 min)')
  })

  it('ends an outage at a rate-limit answer, not at the next sample', async () => {
    const log = logger()
    let now = 0
    const listDevices = jest.fn()
      .mockRejectedValueOnce(new ConnectionError('down'))
      .mockRejectedValueOnce(new RateLimitedError(30 * 60_000))
    const session = new CloudSession({ client: client({ listDevices }), log, intervalMs: 300_000, now: () => now })

    await session.poll()
    now = 5 * 60_000
    await session.poll()

    expect(log.lines).toContain('info Airthings is reachable again after 1 failed poll (5 min)')
  })
})

describe('CloudSession rating ranges', () => {
  const RANGES: SensorThresholds[] = [
    { sensorType: 'radonShortTermAvg', unit: 'bq', ranges: [{ to: 150, rating: 'GOOD' }, { from: 150, rating: 'POOR' }] },
  ]
  const WARMER: SensorThresholds[] = [
    { sensorType: 'radonShortTermAvg', unit: 'bq', ranges: [{ to: 200, rating: 'GOOD' }, { from: 200, rating: 'POOR' }] },
  ]
  const CLIMATE: ListedDevice = {
    ...PLUS,
    serialNumber: '2930000001',
    apiSerialNumber: '2930000001',
    name: 'Zone Two',
    sensors: ['temp', 'pressure'],
  }

  function session(listThresholds: jest.Mock, options: { now?: () => number, devices?: ListedDevice[], budget?: number } = {}) {
    const log = logger()
    const api = client({
      listDevices: jest.fn().mockResolvedValue(options.devices ?? [{ ...PLUS, apiSerialNumber: '2960ABCD01' }]),
      listSamples: jest.fn().mockResolvedValue({ readings: new Map(), ignored: [] }),
      listThresholds,
      rateBudget: () => options.budget === undefined ? undefined : { remaining: options.budget },
    })
    return { log, cloud: new CloudSession({ client: api, log, intervalMs: 300_000, now: options.now ?? (() => 0) }) }
  }

  it.each(['radonLongTermAvg', 'co2', 'pm25', 'pm1', 'voc', 'humidity'])('reads the ranges of a monitor whose only rated sensor is %s', async (sensor) => {
    const listThresholds = jest.fn().mockResolvedValue(RANGES)
    const { cloud } = session(listThresholds, { devices: [{ ...PLUS, sensors: ['temp', sensor] }] })

    await cloud.poll()
    expect(listThresholds).toHaveBeenCalledTimes(1)
  })

  it('reads the ranges after the samples, with the serial as Airthings sent it, and attaches them', async () => {
    const listThresholds = jest.fn().mockResolvedValue(RANGES)
    const { cloud } = session(listThresholds)

    const outcome = await cloud.poll()

    expect(listThresholds).toHaveBeenCalledWith(PLUS.accountId, '2960ABCD01')
    expect(outcome.view?.monitors[0]?.thresholds).toEqual({
      radon: [{ to: 150, rating: 'good' }, { from: 150, rating: 'poor' }],
    })
  })

  it('reads them again only after six hours, and skips a monitor no range can rate', async () => {
    let now = 0
    const listThresholds = jest.fn().mockResolvedValue(RANGES)
    const { cloud } = session(listThresholds, { now: () => now, devices: [PLUS, CLIMATE] })

    await cloud.poll()
    now = THRESHOLDS_REFRESH_MS - 1
    const held = await cloud.poll()
    now = THRESHOLDS_REFRESH_MS
    await cloud.poll()

    expect(held.view?.monitors.find((monitor) => monitor.serialNumber === PLUS.serialNumber)?.thresholds).toBeDefined()
    expect(listThresholds).toHaveBeenCalledTimes(2)
    expect(listThresholds.mock.calls.every(([, serial]) => serial === PLUS.apiSerialNumber)).toBe(true)
  })

  it('keeps the poll and the last ranges when a read fails, warns once, and tries again later', async () => {
    let now = 0
    const listThresholds = jest.fn()
      .mockResolvedValueOnce(RANGES)
      .mockRejectedValueOnce(new ConnectionError('down'))
      .mockRejectedValueOnce(new ConnectionError('down'))
      .mockResolvedValueOnce(WARMER)
    const { cloud, log } = session(listThresholds, { now: () => now })

    await cloud.poll()
    now = THRESHOLDS_REFRESH_MS
    const failed = await cloud.poll()
    now += THRESHOLDS_RETRY_MS - 1
    await cloud.poll()
    now += 1
    await cloud.poll()
    now += THRESHOLDS_RETRY_MS
    const recovered = await cloud.poll()

    expect(failed.countAs).toBe('ok')
    expect(failed.view?.monitors[0]?.thresholds?.radon?.[0]).toEqual({ to: 150, rating: 'good' })
    expect(listThresholds).toHaveBeenCalledTimes(4)
    expect(log.lines.filter((line) => line.includes('could not read the Airthings rating ranges'))).toEqual([
      'warn Zone One: could not read the Airthings rating ranges: down. Trying again in 30 min',
    ])
    expect(log.lines).toContain('info Zone One: Airthings rating ranges read again')
    expect(log.lines).toContain('info Zone One: Airthings rating ranges changed')
    expect(recovered.view?.monitors[0]?.thresholds?.radon?.[0]).toEqual({ to: 200, rating: 'good' })
  })

  it('waits out a rate limit and leaves ranges for later when the budget is low', async () => {
    let now = 0
    const limited = jest.fn().mockRejectedValue(new RateLimitedError(120_000))
    const first = session(limited, { now: () => now })

    const outcome = await first.cloud.poll()
    now = 119_999
    await first.cloud.poll()

    expect(outcome.countAs).toBe('ok')
    expect(outcome.view?.monitors[0]?.thresholds).toBeUndefined()
    expect(limited).toHaveBeenCalledTimes(1)
    expect(first.log.lines).toContain('info Zone One: could not read the Airthings rating ranges: Airthings rate limit reached. Retry in 120s')

    const deferred = jest.fn().mockResolvedValue(RANGES)
    const low = session(deferred, { budget: THRESHOLDS_BUDGET_RESERVE })
    await low.cloud.poll()
    expect(deferred).not.toHaveBeenCalled()
  })

  it.each([
    ['a 404', new HttpStatusError(404, 'thresholds'), 'Airthings thresholds returned 404'],
    ['an answer it cannot read', new ProtocolError('Airthings returned a threshold list this plugin could not use'), 'could not use'],
    ['a refusal', new AuthError(), 'Airthings refused them for this monitor'],
  ])('waits the full refresh after %s, and does not blame the credentials', async (_label, error, reason) => {
    let now = 0
    const listThresholds = jest.fn().mockRejectedValue(error)
    const { cloud, log } = session(listThresholds, { now: () => now })

    await cloud.poll()
    now = THRESHOLDS_RETRY_MS
    await cloud.poll()
    now = THRESHOLDS_REFRESH_MS
    await cloud.poll()

    expect(listThresholds).toHaveBeenCalledTimes(2)
    const warnings = log.lines.filter((line) => line.includes('rating ranges'))
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain(reason)
    expect(warnings[0]).toContain('Trying again in 6 h')
    expect(warnings[0]).not.toContain('client credentials')
  })

  it('leaves the rest of the monitors for the next poll once the reads take too long', async () => {
    let now = 0
    const second = { ...PLUS, serialNumber: '2960000002', apiSerialNumber: '2960000002', name: 'Zone Two' }
    const listThresholds = jest.fn().mockImplementation(async () => {
      now += THRESHOLDS_PASS_MS
      return RANGES
    })
    const { cloud } = session(listThresholds, { now: () => now, devices: [PLUS, second] })

    const first = await cloud.poll()
    const next = await cloud.poll()

    expect(first.view?.monitors.map((monitor) => monitor.thresholds !== undefined)).toEqual([true, false])
    expect(next.view?.monitors.map((monitor) => monitor.thresholds !== undefined)).toEqual([true, true])
    expect(listThresholds.mock.calls.map(([, serial]) => serial)).toEqual(['2960000001', '2960000002'])
  })

  it('stops the poll when it is aborted during a read', async () => {
    const { cloud } = session(jest.fn().mockRejectedValue(new AbortedError()))

    const outcome = await cloud.poll()

    expect(outcome.view).toBeUndefined()
    expect(outcome.countAs).toBe('wait')
  })
})
