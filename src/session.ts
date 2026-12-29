/**
 * Copyright (c) 2026 tbaur
 *
 * Licensed under the Apache License, Version 2.0
 * See LICENSE file for full license text
 *
 * @fileoverview One poll: device list, samples, and the wait until the next one.
 *
 * A sensor page and the token refresh are one poll. Retries inside a poll
 * do not exist. The next poll waits the interval, unless the client was
 * rejected or the hourly budget was spent. A rejected client is retried
 * quickly at first, then at the interval, but never more often than every
 * five minutes.
 *
 * After the samples, a poll reads the rating ranges of each monitor that
 * is due. A failed read there is logged and tried again later. It does not
 * fail the poll, because the samples are already read.
 */

import type { CloudClient } from './api/client'
import { hasPublishableSensor, planFor, unknownSensorNames } from './readings/plan'
import { deviceThresholds, ratedSensors, sameThresholds } from './readings/thresholds'
import {
  DEVICE_LIST_EVERY,
  DEVICE_LIST_MAX_AGE_MS,
  FAILURES_BEFORE_STALE,
  THRESHOLDS_BUDGET_RESERVE,
  THRESHOLDS_PASS_MS,
  THRESHOLDS_REFRESH_MS,
  THRESHOLDS_RETRY_MS,
} from './settings'
import type {
  CloudView,
  DeviceThresholds,
  ListedDevice,
  MonitorSnapshot,
  NormalizedReading,
  PluginLogger,
  PollOutcome,
} from './types'
import {
  AbortedError,
  AuthError,
  ConnectionError,
  HttpStatusError,
  NoAccountsError,
  ProtocolError,
  RateLimitedError,
  describeError,
} from './utils/errors'
import { formatDuration } from './readings/report'
import { forLog } from './utils/redact'

const BACKOFF_MS = [5_000, 15_000, 30_000, 60_000, 120_000, 300_000]
const SETTLED_BACKOFF_MS = 300_000

interface ThresholdState {
  /** The last ranges read in this run. */
  thresholds?: DeviceThresholds
  /** When to read them again. */
  nextAt: number
  /** A failed read was logged, and no read has succeeded since. */
  failureLogged: boolean
}

interface SessionOptions {
  client: CloudClient
  log: PluginLogger
  intervalMs: number
  /** The sensors that an earlier run stored for a monitor, for a device list that comes without them. */
  storedSensors?: (serialNumber: string) => readonly string[] | undefined
  now?: () => number
}

/** Polls Airthings and turns failures into a wait, not a tight loop. */
export class CloudSession {
  private devices: ListedDevice[] | undefined
  private listReadAt = 0
  private polls = 0
  /**
   * A complete device list was read, but no poll has completed with it yet.
   * Removal counts fresh lists, so the next completed poll still reports it.
   */
  private listUnreported = false
  /** Rejected-client polls in a row. Cleared only by an accepted poll. */
  private authStreak = 0
  private authOpen = false
  /** Unreachable polls in a row. A rejected client does not count. */
  private outageStreak = 0
  private authLogged = false
  private outageLogged = false
  /** Failed polls since the last accepted one, and when the first of them ran. */
  private failedPolls = 0
  private failingSince?: number
  private readonly announcedUnknown = new Set<string>()
  private readonly thresholds = new Map<string, ThresholdState>()

  constructor(private readonly options: SessionOptions) {}

  abort(): void {
    this.options.client.abort()
  }

  async poll(): Promise<PollOutcome> {
    const now = this.now()
    const blocked = this.options.client.blockedForMs(now)
    if (blocked > 0) {
      return idle(blocked)
    }
    try {
      const view = await this.load()
      this.authStreak = 0
      this.authOpen = false
      this.outageStreak = 0
      this.noteRecovery()
      return {
        waitMs: this.options.intervalMs,
        unreachable: false,
        authFailed: false,
        cloudOffline: false,
        reportSignals: true,
        countAs: 'ok',
        view,
      }
    } catch (error) {
      return this.fail(error)
    }
  }

  private isListDue(): boolean {
    return this.polls % DEVICE_LIST_EVERY === 0 || this.now() - this.listReadAt >= DEVICE_LIST_MAX_AGE_MS
  }

  private async load(): Promise<CloudView> {
    if (this.devices === undefined || this.isListDue()) {
      try {
        const listed = this.retainSensors(await this.options.client.listDevices())
        this.devices = dedupe(listed, this.options.log)
        this.listUnreported = this.options.client.deviceListComplete?.() ?? true
        this.polls = 0
        this.listReadAt = this.now()
      } catch (error) {
        if (error instanceof NoAccountsError && this.devices !== undefined) {
          // This poll stops before samples. The remembered device list stays.
          // polls = 1 keeps the later sample cadence, and the account list is tried again on that cadence.
          this.polls = 1
          this.listReadAt = this.now()
        }
        throw error
      }
    }
    // Count the poll before the sample read, so a failed read does not make
    // the next poll fetch the account and device lists again.
    this.polls += 1
    const accountIds = this.devices.map((device) => device.accountId)
    const batch = await this.options.client.listSamples(accountIds)
    this.logUnmapped(this.devices)
    this.logIgnored(batch.ignored)
    await this.refreshThresholds(this.devices)
    const deviceListFresh = this.listUnreported
    this.listUnreported = false
    return {
      deviceListFresh,
      ignored: batch.ignored,
      listedSerials: this.devices.map((device) => device.serialNumber),
      emptyAccounts: this.options.client.emptyAccounts?.() ?? [],
      monitors: this.devices.flatMap((device) => publishable(
        device,
        batch.readings,
        this.thresholds.get(device.serialNumber)?.thresholds,
      )),
    }
  }

  /** A device without its sensor list keeps the one it had, in this run or in the accessory cache. */
  private retainSensors(incoming: readonly ListedDevice[]): ListedDevice[] {
    const prior = new Map((this.devices ?? []).map((device) => [device.serialNumber, device.sensors]))
    return incoming.map((device) => {
      if (!device.sensorsOmitted) {
        return device
      }
      const kept = prior.get(device.serialNumber) ?? this.options.storedSensors?.(device.serialNumber)
      return kept === undefined ? { ...device, sensors: [] } : { ...device, sensors: kept, sensorsOmitted: false }
    })
  }

  /** Read the rating ranges of each monitor whose tile they rate, when they are due. */
  private async refreshThresholds(devices: readonly ListedDevice[]): Promise<void> {
    const listed = new Set(devices.map((device) => device.serialNumber))
    for (const serial of [...this.thresholds.keys()]) {
      if (!listed.has(serial)) {
        this.thresholds.delete(serial)
      }
    }
    const started = this.now()
    for (const device of devices) {
      const state = this.thresholds.get(device.serialNumber)
      if (!ratesTile(device) || (state !== undefined && state.nextAt > this.now())) {
        continue
      }
      if (!this.budgetAllowsThresholds() || this.now() - started >= THRESHOLDS_PASS_MS) {
        return
      }
      try {
        const rows = await this.options.client.listThresholds(device.accountId, device.apiSerialNumber)
        this.noteThresholds(device, deviceThresholds(rows), state)
      } catch (error) {
        if (error instanceof AbortedError) {
          throw error
        }
        this.noteThresholdFailure(device, error, state)
        if (error instanceof RateLimitedError) {
          return
        }
      }
    }
  }

  private budgetAllowsThresholds(): boolean {
    const budget = this.options.client.rateBudget?.()
    return budget === undefined || budget.remaining > THRESHOLDS_BUDGET_RESERVE
  }

  private noteThresholds(device: ListedDevice, thresholds: DeviceThresholds, state: ThresholdState | undefined): void {
    const who = forLog(deviceLabel(device))
    if (state?.failureLogged === true) {
      this.options.log.info(`${who}: Airthings rating ranges read again`)
    }
    if (state?.thresholds === undefined) {
      const sensors = ratedSensors(thresholds)
      this.options.log.debug(`${who}: Airthings rating ranges for ${sensors.length > 0 ? sensors.join(', ') : 'no sensor on the tile'}`)
    } else if (!sameThresholds(state.thresholds, thresholds)) {
      this.options.log.info(`${who}: Airthings rating ranges changed`)
    }
    this.thresholds.set(device.serialNumber, {
      thresholds,
      nextAt: this.now() + THRESHOLDS_REFRESH_MS,
      failureLogged: false,
    })
  }

  private noteThresholdFailure(device: ListedDevice, error: unknown, state: ThresholdState | undefined): void {
    const waitMs = thresholdRetryMs(error)
    if (state?.failureLogged !== true) {
      // A 401 or 403 here is this monitor's ranges being refused. The samples
      // were just read with the same token, so it is not the credentials.
      const reason = error instanceof AuthError ? 'Airthings refused them for this monitor' : describeError(error)
      const line = `${forLog(deviceLabel(device))}: could not read the Airthings rating ranges: ${reason}`
      // A rate-limit message already says when to retry.
      if (error instanceof RateLimitedError) {
        this.options.log.info(line)
      } else {
        this.options.log.warn(`${line}. Trying again in ${formatDuration(waitMs)}`)
      }
    }
    this.thresholds.set(device.serialNumber, {
      thresholds: state?.thresholds,
      nextAt: this.now() + waitMs,
      failureLogged: true,
    })
  }

  private fail(error: unknown): PollOutcome {
    if (error instanceof AbortedError) {
      return idle(this.options.intervalMs)
    }
    if (error instanceof RateLimitedError) {
      this.noteRecovery()
      this.options.log.info(error.message)
      return idle(error.retryAfterMs)
    }
    if (error instanceof AuthError) {
      this.noteFailure()
      this.logAuth()
      this.authStreak += 1
      this.authOpen = true
      return {
        waitMs: backoffMs(this.authStreak, this.options.intervalMs),
        unreachable: this.authStreak >= FAILURES_BEFORE_STALE,
        authFailed: true,
        cloudOffline: false,
        reportSignals: true,
        countAs: 'error',
      }
    }
    if (error instanceof NoAccountsError) {
      this.noteRecovery()
      return {
        waitMs: this.options.intervalMs,
        unreachable: false,
        authFailed: this.authOpen,
        cloudOffline: false,
        reportSignals: false,
        countAs: 'error',
      }
    }
    if (countsAsOutage(error)) {
      this.noteFailure()
      this.logOutage(error)
      this.outageStreak += 1
      const cloudOffline = !this.authOpen && this.outageStreak >= FAILURES_BEFORE_STALE
      return {
        waitMs: this.options.intervalMs,
        unreachable: this.outageStreak >= FAILURES_BEFORE_STALE,
        authFailed: this.authOpen,
        cloudOffline,
        reportSignals: true,
        countAs: 'error',
      }
    }
    this.options.log.error(`Airthings poll failed: ${describeError(error)}`)
    return {
      waitMs: this.options.intervalMs,
      unreachable: false,
      authFailed: this.authOpen,
      cloudOffline: false,
      reportSignals: false,
      countAs: 'error',
    }
  }

  private logAuth(): void {
    if (this.authLogged) {
      return
    }
    this.authLogged = true
    this.options.log.error('Airthings rejected the client credentials')
  }

  private logOutage(error: unknown): void {
    const line = `Airthings is unreachable: ${describeError(error)}`
    if (this.outageLogged) {
      this.options.log.debug(line)
      return
    }
    this.outageLogged = true
    this.options.log.warn(line)
  }

  private noteFailure(): void {
    this.failedPolls += 1
    this.failingSince ??= this.now()
  }

  private noteRecovery(): void {
    const failed = this.failedPolls
    const since = this.failingSince
    this.failedPolls = 0
    this.failingSince = undefined
    if (!this.authLogged && !this.outageLogged) {
      return
    }
    this.authLogged = false
    this.outageLogged = false
    const polls = failed === 1 ? '1 failed poll' : `${failed} failed polls`
    const elapsed = since === undefined ? 0 : this.now() - since
    const duration = elapsed >= 60_000 ? ` (${formatDuration(elapsed)})` : ''
    this.options.log.info(`Airthings is reachable again after ${polls}${duration}`)
  }

  private logUnmapped(devices: readonly ListedDevice[]): void {
    for (const device of devices) {
      const names = unknownSensorNames(device.sensors)
      if (names.length === 0) {
        continue
      }
      const key = `${device.serialNumber}:${names.join(',')}`
      if (this.announcedUnknown.has(key)) {
        continue
      }
      this.announcedUnknown.add(key)
      this.options.log.info(`${forLog(device.name)} reports unmapped sensors: ${names.map((name) => forLog(name)).join(', ')}`)
    }
  }

  private logIgnored(tokens: readonly string[]): void {
    for (const token of tokens) {
      if (this.announcedUnknown.has(token)) {
        continue
      }
      this.announcedUnknown.add(token)
      const [serial = '', sensorType = '', unit = ''] = token.split('\t')
      const device = this.devices?.find((item) => item.serialNumber === serial)
      const who = device !== undefined && device.name.trim().length > 0 ? device.name : serial
      const unitText = unit.length > 0 ? `unit "${forLog(unit)}"` : 'no unit'
      this.options.log.info(`${forLog(who)} did not use ${forLog(sensorType)}; ${unitText} is not converted`)
    }
  }

  private now(): number {
    return this.options.now?.() ?? Date.now()
  }
}

/** The wait after this many rejected polls in a row: the ladder, then the interval, and at least five minutes. */
export function backoffMs(failures: number, intervalMs: number): number {
  return BACKOFF_MS[Math.max(failures, 1) - 1] ?? Math.max(intervalMs, SETTLED_BACKOFF_MS)
}

/** A poll that did not learn whether Airthings is up. The last signal rows stay. */
function idle(waitMs: number): PollOutcome {
  return {
    waitMs,
    unreachable: false,
    authFailed: false,
    cloudOffline: false,
    reportSignals: false,
    countAs: 'wait',
  }
}

function countsAsOutage(error: unknown): boolean {
  if (error instanceof AuthError || error instanceof RateLimitedError) {
    return false
  }
  if (error instanceof ConnectionError || error instanceof ProtocolError) {
    return true
  }
  if (error instanceof HttpStatusError) {
    return error.status >= 500 || error.status === 408
  }
  return false
}

function dedupe(devices: readonly ListedDevice[], log: PluginLogger): ListedDevice[] {
  const seen = new Set<string>()
  const unique: ListedDevice[] = []
  for (const device of devices) {
    if (seen.has(device.serialNumber)) {
      log.warn(`duplicate serial ${forLog(device.serialNumber)} ignored`)
      continue
    }
    seen.add(device.serialNumber)
    unique.push(device)
  }
  return unique
}

/**
 * When to read a monitor's ranges again after a failure: the wait a 429
 * names, soon after a failure that may pass, and at the normal refresh after
 * a refusal or an answer that will not change on its own.
 */
function thresholdRetryMs(error: unknown): number {
  if (error instanceof RateLimitedError) {
    return error.retryAfterMs
  }
  const lasting = error instanceof AuthError
    || error instanceof ProtocolError
    || (error instanceof HttpStatusError && error.status < 500 && error.status !== 408)
  return lasting ? THRESHOLDS_REFRESH_MS : THRESHOLDS_RETRY_MS
}

/** True when the device has a sensor that counts for the tile, so its ranges are worth a request. */
function ratesTile(device: ListedDevice): boolean {
  const plan = planFor(device.sensors)
  return plan.radonShort || plan.radonLong || plan.carbonDioxide || plan.pm25 || plan.pm1 || plan.voc || plan.humidity
}

function deviceLabel(device: ListedDevice): string {
  return device.name.trim().length > 0 ? device.name : device.serialNumber
}

function publishable(
  device: ListedDevice,
  readings: ReadonlyMap<string, NormalizedReading>,
  thresholds: DeviceThresholds | undefined,
): MonitorSnapshot[] {
  if (!hasPublishableSensor(planFor(device.sensors))) {
    return []
  }
  return [{
    accountId: device.accountId,
    serialNumber: device.serialNumber,
    name: device.name,
    type: device.type,
    productName: device.productName,
    sensors: device.sensors,
    samplePresent: readings.has(device.serialNumber),
    reading: readings.get(device.serialNumber) ?? { active: false },
    thresholds,
  }]
}
