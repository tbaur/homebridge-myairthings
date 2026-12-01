/**
 * Copyright (c) 2026 tbaur
 *
 * Licensed under the Apache License, Version 2.0
 * See LICENSE file for full license text
 *
 * @fileoverview The platform. It owns which accessories exist, and nothing else.
 *
 * A monitor's identity is its serial number. Adopting a cached accessory keeps
 * the room and the automations. A bad config leaves those accessories
 * registered and answering No Response. A failed poll does not remove one.
 * A monitor is removed only after a device list that succeeded and omitted it.
 */

import type { API, DynamicPlatformPlugin, Logging, PlatformAccessory, PlatformConfig } from 'homebridge'

import { AirthingsClient } from './api/client'
import { AirthingsSignals, createAirthingsSignals, PAGERDUTY_STARTUP_LOG } from './airthings-signals'
import { DiagnosticsCollector } from './diagnostics/collector'
import type { DiagnosticsMessage, RestTransportState } from './diagnostics/format'
import { resolveRestTransportState } from './diagnostics/format'
import { MonitorAccessory, readingFromAccessory } from './devices/monitor'
import type { AccessoryHost } from './devices/host'
import { CloudSession } from './session'
import { DEFAULT_CO2_DETECTED_PPM, DEFAULT_NAME, PLATFORM_NAME, PLUGIN_NAME, readPluginVersion, UUID_PREFIX } from './settings'
import type { CloudView, MonitorSnapshot, PluginLogger, PollOutcome, ResolvedConfig } from './types'
import { parseAccessoryContext, writeContext } from './utils/context'
import { planFor } from './readings/plan'
import { ReadingReporter } from './readings/report'
import { isFresh } from './readings/sample'
import { describeError } from './utils/errors'
import { homeKitName, modelLabel } from './utils/names'
import { forLog } from './utils/redact'
import { startupLines } from './utils/startup-report'
import { validateConfig } from './utils/validators'

const running = new WeakSet<API>()

/** Homebridge's dynamic platform for an Airthings account. */
export class AirthingsPlatform implements DynamicPlatformPlugin, AccessoryHost {
  readonly api: API
  readonly log: Logging
  readonly pluginVersion: string
  private readonly restored = new Map<string, PlatformAccessory>()
  private readonly handlers = new Map<string, MonitorAccessory>()
  private readonly diagnostics = new DiagnosticsCollector()
  private config?: ResolvedConfig
  private session?: CloudSession
  private client?: AirthingsClient
  private readonly reporter = new ReadingReporter()
  /** When the next poll runs, for the poll summary line. */
  private nextWaitMs = 0
  private timer?: ReturnType<typeof setTimeout>
  private diagnosticsTimer?: ReturnType<typeof setInterval>
  private signals?: AirthingsSignals
  private pagerDutyLogged = false
  /** The last completed poll was a rejected client. */
  private authFailed = false
  private cloudOffline = false
  private launched = false
  private stopped = false
  private announced = false
  private cyclePromise: Promise<void> = Promise.resolve()

  constructor(log: Logging, platformConfig: PlatformConfig, api: API) {
    this.log = log
    this.api = api
    this.pluginVersion = readPluginVersion(log)
    if (running.has(api)) {
      const blockName = configuredBlockName(platformConfig)
      this.log.error(`platform name "${forLog(blockName)}" is disabled. Another ${PLATFORM_NAME} block is already running`)
      api.on('didFinishLaunching', () => this.keepRestoredUnavailable())
      return
    }
    running.add(api)
    const result = validateConfig(platformConfig)
    for (const note of result.notes) {
      this.log.info(note)
    }
    for (const warning of result.warnings) {
      this.log.warn(warning)
    }
    if (result.status !== 'ok' || result.config === undefined) {
      if (result.status === 'notConfigured') {
        for (const error of result.errors) {
          this.log.error(error)
        }
        this.log.info(`no client credentials set; ${DEFAULT_NAME} is not started`)
      } else {
        for (const error of result.errors) {
          this.log.error(error)
        }
        this.log.error('platform disabled; cached accessories kept')
      }
      api.on('didFinishLaunching', () => this.keepRestoredUnavailable())
      return
    }
    this.config = result.config
    if (result.config.pagerdutySignals) {
      this.signals = createAirthingsSignals({
        plugin: PLUGIN_NAME,
        storagePath: this.api.user.storagePath(),
        log: this.log,
      })
    }
    api.on('didFinishLaunching', () => {
      if (this.launched) {
        return
      }
      this.launched = true
      this.attachRestored()
      this.logPagerDuty()
      this.cyclePromise = this.cycle()
      this.startDiagnostics()
    })
    api.on('shutdown', () => {
      this.stop()
    })
  }

  get hap(): API['hap'] {
    return this.api.hap
  }

  get co2DetectedPpm(): number {
    return this.config?.co2DetectedPpm ?? DEFAULT_CO2_DETECTED_PPM
  }

  /** Resolves when the current poll has finished. */
  settled(): Promise<void> {
    return this.cyclePromise
  }

  configureAccessory(accessory: PlatformAccessory): void {
    this.restored.set(accessory.UUID, accessory)
  }

  /** Handlers for accessories Homebridge restored, so an outage can mark them inactive before the next good poll. */
  private attachRestored(): void {
    for (const accessory of this.restored.values()) {
      if (this.handlers.has(accessory.UUID)) {
        continue
      }
      const context = parseAccessoryContext(accessory.context)
      if (context === undefined) {
        continue
      }
      const handler = new MonitorAccessory({
        host: this,
        accessory,
        displayName: accessory.displayName,
        model: modelLabel(context.deviceType, context.productName),
        serialNumber: context.serialNumber,
        unavailable: false,
      })
      const recordedAt = context.recordedAt
      handler.sync({
        sensors: context.sensors,
        battery: context.reportsBattery,
        reading: {
          active: isFresh(recordedAt, Date.now()),
          recordedAt,
          ...readingFromAccessory(accessory, this.hap),
        },
        thresholds: context.thresholds,
      })
      this.handlers.set(accessory.UUID, handler)
    }
  }

  noteSampleExpired(serialNumber: string): void {
    if (this.stopped || this.authFailed || this.cloudOffline) {
      return
    }
    this.signals?.expire(serialNumber)
  }

  private async cycle(): Promise<void> {
    if (this.stopped || this.config === undefined) {
      return
    }
    this.client ??= new AirthingsClient({
      clientId: this.config.clientId,
      clientSecret: this.config.clientSecret,
      log: this.log,
    })
    this.session ??= new CloudSession({
      client: this.client,
      log: this.log,
      intervalMs: this.config.refreshIntervalSec * 1000,
    })
    const started = Date.now()
    // A fault in this plugin is not a reason to poll faster than configured.
    let waitMs = this.config.refreshIntervalSec * 1000
    try {
      const outcome = await this.session.poll()
      this.diagnostics.apiRequest(Date.now() - started, outcome.countAs)
      waitMs = outcome.waitMs
      if (this.stopped) {
        return
      }
      this.nextWaitMs = waitMs
      this.applyOutcome(outcome)
    } catch (error) {
      this.log.error(`poll failed: ${describeError(error)}`)
      this.markStale('poll failed')
    }
    this.schedule(waitMs)
  }

  private applyOutcome(outcome: PollOutcome): void {
    if (outcome.reportSignals) {
      this.authFailed = outcome.authFailed
      this.cloudOffline = outcome.cloudOffline
    }
    if (outcome.view !== undefined) {
      this.applyView(outcome.view)
    }
    this.noteSignals(outcome)
    if (outcome.unreachable) {
      this.markStale()
    }
  }

  private noteSignals(outcome: PollOutcome): void {
    if (this.signals === undefined) {
      return
    }
    // A rate-limit wait, or an error we do not classify, leaves the last rows
    // alone. Writing "clear" there would resolve a real page.
    if (!outcome.reportSignals) {
      return
    }
    this.signals.record({
      authFailed: outcome.authFailed,
      cloudOffline: outcome.cloudOffline,
      monitors: outcome.view?.monitors.map((monitor) => ({
        serialNumber: monitor.serialNumber,
        name: monitor.name,
        // The handler holds the last sample when this poll had none for the monitor.
        fresh: this.handlers.get(this.uuid(monitor.serialNumber))?.isLive() ?? monitor.reading.active,
      })),
      deviceListFresh: outcome.view?.deviceListFresh ?? false,
    })
  }

  private logPagerDuty(): void {
    if (this.signals === undefined || this.pagerDutyLogged) {
      return
    }
    this.pagerDutyLogged = true
    this.log.info(PAGERDUTY_STARTUP_LOG)
  }

  private applyView(view: CloudView): void {
    const monitors = view.monitors.map((monitor) => this.withCachedThresholds(monitor))
    const wanted = new Map(monitors.map((monitor) => [this.uuid(monitor.serialNumber), monitor]))
    const listed = new Set(view.listedSerials.map((serial) => this.uuid(serial)))
    const removed = view.deviceListFresh ? this.removeMissing(listed) : 0
    const created: PlatformAccessory[] = []
    for (const [uuid, snapshot] of wanted) {
      const existing = this.restored.get(uuid)
      const accessory = existing ?? this.createAccessory(snapshot, uuid)
      if (existing === undefined) {
        created.push(accessory)
      }
      this.adopt(accessory, snapshot)
    }
    if (created.length > 0) {
      this.api.registerPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, created)
    }
    this.report(monitors, created.length, removed)
    this.logReadings(monitors)
  }

  /**
   * Until this run has read a monitor's ranges, the ones cached on its
   * accessory rate the tile, so a restart or a failed read does not flip it.
   */
  private withCachedThresholds(monitor: MonitorSnapshot): MonitorSnapshot {
    if (monitor.thresholds !== undefined) {
      return monitor
    }
    const cached = parseAccessoryContext(this.restored.get(this.uuid(monitor.serialNumber))?.context)?.thresholds
    return cached === undefined ? monitor : { ...monitor, thresholds: cached }
  }

  private uuidDisplayName(serialNumber: string, fallback: string): string {
    return this.restored.get(this.uuid(serialNumber))?.displayName ?? fallback
  }

  private createAccessory(snapshot: MonitorSnapshot, uuid: string): PlatformAccessory {
    const name = homeKitName(snapshot.name, snapshot.serialNumber)
    return new this.api.platformAccessory(name, uuid, this.api.hap.Categories.SENSOR)
  }

  private adopt(accessory: PlatformAccessory, snapshot: MonitorSnapshot): void {
    const previous = parseAccessoryContext(accessory.context)
    // The Home app keeps a rename made there to itself, so the name published
    // here is always the one from Airthings.
    const display = homeKitName(snapshot.name, snapshot.serialNumber)
    if (accessory.displayName !== display) {
      accessory.updateDisplayName(display)
    }
    accessory.category = this.api.hap.Categories.SENSOR
    const existing = this.handlers.get(accessory.UUID)
    // A poll with no sample for this monitor says nothing new about it. The
    // last sample stays, and its own age decides whether the monitor is live.
    const reading = snapshot.samplePresent || existing === undefined
      ? snapshot.reading
      : existing.heldReading(Date.now())
    const battery = previous?.reportsBattery === true || reading.batteryPercent !== undefined
    writeContext(accessory, { ...snapshot, reading }, battery)
    this.restored.set(accessory.UUID, accessory)
    const handler = existing ?? new MonitorAccessory({
      host: this,
      accessory,
      displayName: accessory.displayName,
      model: modelLabel(snapshot.type, snapshot.productName),
      serialNumber: snapshot.serialNumber,
      unavailable: false,
    })
    handler.updateIdentity({
      displayName: accessory.displayName,
      model: modelLabel(snapshot.type, snapshot.productName),
      serialNumber: snapshot.serialNumber,
    })
    handler.sync({ sensors: snapshot.sensors, battery, reading, thresholds: snapshot.thresholds })
    this.handlers.set(accessory.UUID, handler)
  }

  private removeMissing(keep: ReadonlySet<string>): number {
    const stale: PlatformAccessory[] = []
    for (const [uuid, accessory] of this.restored) {
      if (keep.has(uuid)) {
        continue
      }
      this.log.info(`removing ${forLog(accessory.displayName)}`)
      const serialNumber = parseAccessoryContext(accessory.context)?.serialNumber
      if (serialNumber !== undefined) {
        this.reporter.forget(serialNumber)
      }
      stale.push(accessory)
      this.handlers.get(uuid)?.release()
      this.restored.delete(uuid)
      this.handlers.delete(uuid)
    }
    if (stale.length > 0) {
      this.api.unregisterPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, stale)
    }
    return stale.length
  }

  private report(monitors: readonly MonitorSnapshot[], created: number, removed: number): void {
    if (this.announced && created === 0 && removed === 0) {
      return
    }
    this.announced = true
    const lines = startupLines({
      version: this.pluginVersion,
      name: this.config?.name ?? DEFAULT_NAME,
      monitors,
      refreshIntervalSec: this.config?.refreshIntervalSec ?? 0,
      created,
      removed,
    })
    for (const line of lines) {
      this.log.info(line)
    }
  }

  /** A line per monitor when its sample is new or something about it changed, then one debug line for the poll. */
  private logReadings(monitors: readonly MonitorSnapshot[]): void {
    const now = Date.now()
    let fresh = 0
    let unchanged = 0
    let missing = 0
    for (const monitor of monitors) {
      if (!monitor.samplePresent) {
        missing += 1
        continue
      }
      const result = this.reporter.observe({
        serialNumber: monitor.serialNumber,
        name: this.uuidDisplayName(monitor.serialNumber, monitor.name),
        plan: planFor(monitor.sensors),
        reading: monitor.reading,
        thresholds: monitor.thresholds,
        co2AlertPpm: this.co2DetectedPpm,
        pollIntervalMs: (this.config?.refreshIntervalSec ?? 0) * 1000,
        now,
      })
      for (const line of result.lines) {
        this.log.info(line)
      }
      if (result.sample === 'new') {
        fresh += 1
      } else if (result.sample === 'unchanged') {
        unchanged += 1
      } else {
        missing += 1
      }
    }
    if (this.config?.debug !== true) {
      return
    }
    const budget = this.client?.rateBudget()
    const budgetText = budget === undefined
      ? ''
      : ` (rate budget ${budget.remaining}${budget.limit === undefined ? '' : `/${budget.limit}`})`
    this.log.debug(
      `Poll ok: ${monitors.length} monitor(s), ${fresh} new sample(s), ${unchanged} unchanged, ${missing} without a sample; `
      + `next in ${Math.round(this.nextWaitMs / 1000)}s${budgetText}`,
    )
  }

  private keepRestoredUnavailable(): void {
    for (const accessory of this.restored.values()) {
      const context = parseAccessoryContext(accessory.context)
      new MonitorAccessory({
        host: this,
        accessory,
        displayName: accessory.displayName,
        model: modelLabel(context?.deviceType ?? '', context?.productName),
        serialNumber: context?.serialNumber ?? accessory.UUID,
        unavailable: true,
      })
    }
    if (this.restored.size > 0) {
      this.log.warn(`${this.restored.size} cached accessory(ies) inactive`)
    }
  }

  private markStale(reason = 'three unreachable polls'): void {
    for (const handler of this.handlers.values()) {
      handler.markStale(reason)
    }
  }

  private schedule(waitMs: number): void {
    if (this.stopped) {
      return
    }
    if (this.timer !== undefined) {
      clearTimeout(this.timer)
    }
    this.timer = setTimeout(() => {
      this.cyclePromise = this.cycle()
    }, waitMs)
    this.timer.unref()
  }

  private startDiagnostics(): void {
    const seconds = this.config?.diagnosticsIntervalSec ?? 0
    if (seconds <= 0) {
      return
    }
    this.log.info(this.diagnosticsLine('diagnostics.start'))
    this.diagnosticsTimer = setInterval(() => {
      this.log.info(this.diagnosticsLine('health'))
    }, seconds * 1000)
    this.diagnosticsTimer.unref()
  }

  private diagnosticsLine(msg: DiagnosticsMessage): string {
    let online = 0
    for (const handler of this.handlers.values()) {
      if (handler.isLive()) {
        online += 1
      }
    }
    return this.diagnostics.line({
      msg,
      devicesOnline: online,
      devicesTotal: this.handlers.size,
      restState: this.restState(),
    })
  }

  private restState(): RestTransportState {
    return resolveRestTransportState({
      stopped: this.stopped,
      authFailed: this.authFailed,
      pollingArmed: this.timer !== undefined,
    })
  }

  private stop(): void {
    this.stopped = true
    this.session?.abort()
    if (this.timer !== undefined) {
      clearTimeout(this.timer)
    }
    for (const handler of this.handlers.values()) {
      handler.release()
    }
    if (this.diagnosticsTimer !== undefined) {
      this.log.info(this.diagnosticsLine('diagnostics.stop'))
      clearInterval(this.diagnosticsTimer)
    }
    this.signals?.close()
  }

  private uuid(serialNumber: string): string {
    return this.api.hap.uuid.generate(`${UUID_PREFIX}${serialNumber}`)
  }
}

function configuredBlockName(config: PlatformConfig): string {
  const name = config.name
  if (typeof name === 'string' && name.trim().length > 0) {
    return name.trim()
  }
  return DEFAULT_NAME
}

export type { PluginLogger }
