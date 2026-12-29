/**
 * Copyright (c) 2026 tbaur
 *
 * Licensed under the Apache License, Version 2.0
 * See LICENSE file for full license text
 *
 * @fileoverview Consumer API client.
 *
 * One logical operation is a device list or a sensor page. The session, not
 * this class, decides whether an error is an outage.
 */

import type { HttpResponse, JsonRequest } from './http'
import { requestJson } from './http'
import { rateLimitWaitMs } from './rate-limit'
import {
  MISSING_SERIAL,
  parseAccounts,
  parseDevices,
  parseSensors,
  parseThresholds,
  parseToken,
  UNREADABLE_DEVICE,
} from './parse'
import { accountsUrl, devicesUrl, sensorsUrl, thresholdsUrl } from './urls'
import { normalizeSample, parseRecordedAt } from '../readings/sample'
import {
  CONNECT_TIMEOUT_MS,
  DEFAULT_RATE_LIMIT_WAIT_MS,
  MAX_RESPONSE_BYTES,
  MAX_SENSOR_PAGES,
  REQUEST_TIMEOUT_MS,
  TOKEN_SCOPE,
  TOKEN_URL,
} from '../settings'
import type { ListedDevice, NormalizedReading, PluginLogger, SensorThresholds } from '../types'
import { AuthError, ConnectionError, HttpStatusError, NoAccountsError, ProtocolError, RateLimitedError } from '../utils/errors'
import { forLog } from '../utils/redact'

export interface SampleBatch {
  readings: ReadonlyMap<string, NormalizedReading>
  ignored: readonly string[]
}

/** The hourly request budget from the last response that reported it. */
export interface RateBudget {
  remaining: number
  limit?: number
}

/** What the session needs from the API. */
export interface CloudClient {
  blockedForMs(now: number): number
  rateBudget?(): RateBudget | undefined
  listDevices(): Promise<ListedDevice[]>
  /** False when the last device list had an account or a device that could not be identified. */
  deviceListComplete?(): boolean
  /** The accounts that the last device list had no monitor for. */
  emptyAccounts?(): readonly string[]
  listSamples(accountIds: readonly string[]): Promise<SampleBatch>
  /** One monitor's rating ranges. `serialNumber` is the serial as Airthings sent it. */
  listThresholds(accountId: string, serialNumber: string): Promise<SensorThresholds[]>
  abort(): void
}

interface Token {
  value: string
  type: string
  expiresAt: number
}

interface ClientOptions {
  clientId: string
  clientSecret: string
  transport?: (request: JsonRequest) => Promise<HttpResponse>
  now?: () => number
  log?: PluginLogger
}

/** Talks to the consumer API. Holds the access token and the rate-limit clock. */
export class AirthingsClient implements CloudClient {
  private readonly transport: (request: JsonRequest) => Promise<HttpResponse>
  private readonly now: () => number
  private token?: Token
  private notBefore = 0
  private budget?: RateBudget
  private listComplete = false
  private accountsWithoutDevices: readonly string[] = []
  private abortController = new AbortController()

  constructor(private readonly options: ClientOptions) {
    this.transport = options.transport ?? requestJson
    this.now = options.now ?? Date.now
  }

  blockedForMs(now: number): number {
    return Math.max(0, this.notBefore - now)
  }

  rateBudget(): RateBudget | undefined {
    return this.budget
  }

  deviceListComplete(): boolean {
    return this.listComplete
  }

  emptyAccounts(): readonly string[] {
    return this.accountsWithoutDevices
  }

  abort(): void {
    this.abortController.abort()
    this.abortController = new AbortController()
  }

  async listDevices(): Promise<ListedDevice[]> {
    const { accounts, rejected } = parseAccounts((await this.authorized(accountsUrl(), 'account list')).body)
    if (accounts.length === 0) {
      // No account id was read, so this is not an empty home. Cached monitors stay.
      this.options.log?.info('Airthings returned no accounts')
      throw new NoAccountsError()
    }
    if (rejected > 0) {
      this.options.log?.warn(`${rejected} Airthings account(s) skipped; no usable id`)
    }
    let complete = rejected === 0
    const devices: ListedDevice[] = []
    const empty: string[] = []
    let received = 0
    for (const account of accounts) {
      const parsed = parseDevices((await this.authorized(devicesUrl(account.id), 'device list')).body)
      received += parsed.received
      if (parsed.received === 0) {
        empty.push(account.id)
      }
      for (const serial of parsed.rejected) {
        this.options.log?.warn(rejectedDeviceLine(serial))
        // A record without its serial can be any monitor. One with a serial
        // this plugin does not use is not one that it has an accessory for.
        complete &&= serial !== UNREADABLE_DEVICE && serial !== MISSING_SERIAL
      }
      for (const row of parsed.devices) {
        devices.push({
          accountId: account.id,
          serialNumber: row.serialNumber,
          apiSerialNumber: row.apiSerialNumber,
          name: row.name,
          type: row.type,
          productName: row.productName,
          sensors: row.sensors ?? [],
          sensorsOmitted: row.sensors === undefined,
        })
      }
    }
    if (received > 0 && devices.length === 0) {
      throw new Error('Airthings device list could not be used')
    }
    this.listComplete = complete
    this.accountsWithoutDevices = empty
    return devices
  }

  async listSamples(accountIds: readonly string[]): Promise<SampleBatch> {
    const readings = new Map<string, NormalizedReading>()
    const ignored: string[] = []
    for (const accountId of unique(accountIds)) {
      const page = await this.sensorPages(accountId)
      for (const [serial, reading] of page.readings) {
        readings.set(serial, reading)
      }
      ignored.push(...page.ignored)
    }
    return { readings, ignored }
  }

  async listThresholds(accountId: string, serialNumber: string): Promise<SensorThresholds[]> {
    this.assertBudget()
    return parseThresholds((await this.authorized(thresholdsUrl(accountId, serialNumber), 'thresholds')).body)
  }

  private async sensorPages(accountId: string): Promise<SampleBatch> {
    const readings = new Map<string, NormalizedReading>()
    const ignored: string[] = []
    for (let page = 1; page <= MAX_SENSOR_PAGES; page += 1) {
      this.assertBudget()
      const body = (await this.authorized(sensorsUrl(accountId, page), `sensors page ${page}`)).body
      const parsed = parseSensors(body, parseRecordedAt)
      for (const record of parsed.results) {
        const normalized = normalizeSample(record, this.now())
        readings.set(record.serialNumber, normalized.reading)
        ignored.push(...normalized.ignored)
      }
      if (!parsed.hasNext) {
        return { readings, ignored }
      }
    }
    this.options.log?.error('Airthings sensor results exceeded the page cap')
    return { readings, ignored }
  }

  private assertBudget(): void {
    const wait = this.blockedForMs(this.now())
    if (wait > 0) {
      throw new RateLimitedError(wait)
    }
  }

  /** A GET with the access token. `operation` names the call in an error, never the URL. */
  private async authorized(url: string, operation: string, allowRetry = true): Promise<HttpResponse> {
    await this.ensureToken()
    const token = this.token
    if (token === undefined) {
      throw new AuthError()
    }
    try {
      return await this.call({
        method: 'GET',
        url,
        operation,
        headers: { authorization: `${token.type} ${token.value}` },
        tracksBudget: true,
      })
    } catch (error) {
      if (allowRetry && error instanceof AuthError && this.token !== undefined) {
        this.token = undefined
        return this.authorized(url, operation, false)
      }
      throw error
    }
  }

  private async ensureToken(): Promise<void> {
    const now = this.now()
    if (this.token !== undefined && this.token.expiresAt - 60_000 > now) {
      return
    }
    const response = await this.requestToken()
    const parsed = parseToken(response.body)
    this.token = {
      value: parsed.token,
      type: parsed.type,
      expiresAt: this.now() + parsed.expiresInSec * 1000,
    }
  }

  /**
   * The documented client-credentials body. Airthings answers an unknown
   * client or a wrong secret with 400, not 401, and this body is otherwise
   * fixed, so a 400 here is the credentials.
   */
  private async requestToken(): Promise<HttpResponse> {
    try {
      return await this.call({
        method: 'POST',
        url: TOKEN_URL,
        operation: 'token request',
        body: {
          grant_type: 'client_credentials',
          client_id: this.options.clientId,
          client_secret: this.options.clientSecret,
          scope: [TOKEN_SCOPE],
        },
        // The token host is not the consumer API. Its headers say nothing
        // about the consumer API's hourly budget.
        tracksBudget: false,
      })
    } catch (error) {
      if (error instanceof HttpStatusError && error.status === 400) {
        throw new AuthError()
      }
      throw error
    }
  }

  private async call(request: {
    method: 'GET' | 'POST'
    url: string
    operation: string
    body?: unknown
    headers?: Readonly<Record<string, string>>
    tracksBudget: boolean
  }): Promise<HttpResponse> {
    let response: HttpResponse
    try {
      response = await this.transport({
        method: request.method,
        url: request.url,
        body: request.body,
        headers: request.headers,
        connectTimeoutMs: CONNECT_TIMEOUT_MS,
        totalTimeoutMs: REQUEST_TIMEOUT_MS,
        maxBytes: MAX_RESPONSE_BYTES,
        signal: this.abortController.signal,
      })
    } catch (error) {
      if (error instanceof ConnectionError) {
        throw new ConnectionError(request.operation, { cause: error })
      }
      if (error instanceof ProtocolError) {
        throw new ProtocolError(request.operation, { cause: error })
      }
      throw error
    }
    if (request.tracksBudget) {
      this.note(response.headers)
    }
    return this.interpret(response, request.operation, request.tracksBudget)
  }

  private note(headers: HttpResponse['headers']): void {
    const remaining = headerNumber(headers, 'x-ratelimit-remaining')
    if (remaining !== undefined) {
      const limit = headerNumber(headers, 'x-ratelimit-limit')
      this.budget = limit === undefined ? { remaining } : { remaining, limit }
    }
    const wait = rateLimitWaitMs(headers, this.now())
    if (wait !== undefined) {
      this.notBefore = Math.max(this.notBefore, this.now() + wait)
    }
  }

  private interpret(response: HttpResponse, operation: string, tracksBudget: boolean): HttpResponse {
    if (response.status === 401 || response.status === 403) {
      throw new AuthError()
    }
    if (response.status === 429) {
      // A host outside the budget still says how long to wait for itself.
      const waited = tracksBudget
        ? this.blockedForMs(this.now())
        : rateLimitWaitMs(response.headers, this.now()) ?? 0
      throw new RateLimitedError(waited > 0 ? waited : DEFAULT_RATE_LIMIT_WAIT_MS)
    }
    if (response.status < 200 || response.status >= 300) {
      throw new HttpStatusError(response.status, operation)
    }
    return response
  }
}

function unique(values: readonly string[]): string[] {
  return [...new Set(values)]
}

function rejectedDeviceLine(serial: string): string {
  if (serial === UNREADABLE_DEVICE) {
    return 'a device was skipped; its record could not be read'
  }
  if (serial === MISSING_SERIAL) {
    return 'a device was skipped; it had no serial number'
  }
  return `device serial "${forLog(serial)}" was skipped; a serial is 4 to 32 letters or digits`
}

function headerNumber(headers: HttpResponse['headers'], name: string): number | undefined {
  const raw = headers[name]
  const value = Array.isArray(raw) ? raw[0] : raw
  if (value === undefined || !/^\d+$/.test(value.trim())) {
    return undefined
  }
  return Number(value.trim())
}
