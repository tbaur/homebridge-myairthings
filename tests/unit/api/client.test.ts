/**
 * Copyright (c) 2026 tbaur
 *
 * Licensed under the Apache License, Version 2.0
 * See LICENSE file for full license text
 */

import type { HttpResponse, JsonRequest } from '../../../src/api/http'
import { AirthingsClient } from '../../../src/api/client'
import { rateLimitWaitMs } from '../../../src/api/rate-limit'
import { parseAccounts, parseDevices, parseSensors, parseThresholds, parseToken } from '../../../src/api/parse'
import { accountsUrl, devicesUrl, sensorsUrl, thresholdsUrl } from '../../../src/api/urls'
import { parseRecordedAt } from '../../../src/readings/sample'
import { AuthError, ConnectionError, describeError, HttpStatusError, NoAccountsError, ProtocolError, RateLimitedError } from '../../../src/utils/errors'
import { fakeClientId, fakeClientSecret } from '../../helpers/secrets'

const ACCOUNT = '00000000-0000-0000-0000-000000000001'

function json(status: number, body: unknown, headers: Record<string, string> = {}): HttpResponse {
  return { status, body: JSON.stringify(body), headers }
}

describe('urls', () => {
  it('builds the consumer paths and refuses an account id that could change the path', () => {
    expect(accountsUrl()).toBe('https://consumer-api.airthings.com/v1/accounts')
    expect(devicesUrl(ACCOUNT)).toContain(`/accounts/${ACCOUNT}/devices`)
    expect(devicesUrl('account_01')).toContain('/accounts/account_01/devices')
    expect(sensorsUrl(ACCOUNT, 2)).toContain('unit=metric')
    expect(sensorsUrl(ACCOUNT, 2)).toContain('pageNumber=2')
    for (const unsafe of ['', '../etc', 'a/b', 'a%2Fb', 'a?b', 'a#b', 'a.b', 'x'.repeat(129)]) {
      expect(() => devicesUrl(unsafe)).toThrow(ProtocolError)
    }
  })

  it('builds the thresholds path and refuses a serial that could change the path', () => {
    expect(thresholdsUrl(ACCOUNT, '2960ABCD01'))
      .toBe(`https://consumer-api.airthings.com/v1/accounts/${ACCOUNT}/devices/2960ABCD01/thresholds?unit=metric`)
    for (const unsafe of ['', '296', '../1234', '2960/0001', '2960%2F01', '2960?a=1', '2960.0001', 'x'.repeat(33)]) {
      expect(() => thresholdsUrl(ACCOUNT, unsafe)).toThrow(ProtocolError)
    }
    expect(() => thresholdsUrl('a/b', '2960000001')).toThrow(ProtocolError)
  })
})

describe('rate limit headers', () => {
  const now = Date.parse('2026-01-01T00:00:00Z')

  it('waits until reset when the budget is spent', () => {
    expect(rateLimitWaitMs({ 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String((now / 1000) + 30) }, now)).toBe(30_000)
    expect(rateLimitWaitMs({ 'retry-after': '15' }, now)).toBe(15_000)
    expect(rateLimitWaitMs({ 'x-ratelimit-remaining': '4' }, now)).toBeUndefined()
  })

  it('reads a reset or retry time in every form a server sends', () => {
    expect(rateLimitWaitMs({ 'retry-after': new Date(now + 20_000).toUTCString() }, now)).toBe(20_000)
    expect(rateLimitWaitMs({ 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(now + 45_000) }, now)).toBe(45_000)
    expect(rateLimitWaitMs({ 'x-ratelimit-retry-after': ['7', '9'] }, now)).toBe(7_000)
  })

  it('never waits a negative time or longer than the cap, and has a default', () => {
    expect(rateLimitWaitMs({ 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String((now / 1000) - 30) }, now)).toBe(0)
    expect(rateLimitWaitMs({ 'retry-after': '86400' }, now)).toBe(15 * 60_000)
    expect(rateLimitWaitMs({ 'x-ratelimit-remaining': '0' }, now)).toBe(60_000)
    expect(rateLimitWaitMs({ 'retry-after': 'soon' }, now)).toBe(60_000)
  })
})

describe('parse', () => {
  it('reads a token, accounts, devices, and a sensor page', () => {
    expect(parseToken(JSON.stringify({ access_token: 'test-token', token_type: 'Bearer', expires_in: 10 })).token).toBe('test-token')
    expect(parseAccounts(JSON.stringify({ accounts: [{ id: ACCOUNT }, { id: '' }] }))).toEqual({ accounts: [{ id: ACCOUNT }], rejected: 1 })
    expect(parseDevices(JSON.stringify({
      devices: [{ serialNumber: '2960000001', name: 'Zone One', type: 'VIEW_PLUS', sensors: ['temp', 1] }, { serialNumber: 'no' }],
    }))).toEqual({
      received: 2,
      rejected: ['no'],
      devices: [{ serialNumber: '2960000001', apiSerialNumber: '2960000001', name: 'Zone One', type: 'VIEW_PLUS', sensors: ['temp'] }],
    })
    expect(parseDevices(JSON.stringify({
      devices: [
        { serialNumber: '2989000001', name: 'Zone Two', type: 'RAVEN_RADON', productName: 'Corentium Home 2', sensors: [] },
        { serialNumber: '2989000002', name: 'Zone Three', type: 'UNKNOWN', productName: null, sensors: [] },
      ],
    })).devices.map((device) => device.productName)).toEqual(['Corentium Home 2', undefined])
    const page = parseSensors(JSON.stringify({
      results: [{ serialNumber: '2960000001', recorded: '2026-01-01T00:00:00', batteryPercentage: 90, sensors: [{ sensorType: 'temp', value: 21, unit: 'c' }] }],
      hasNext: true,
    }), parseRecordedAt)
    expect(page.hasNext).toBe(true)
    expect(page.results[0]?.batteryPercent).toBe(90)
    expect(parseSensors(JSON.stringify({
      results: [{ serialNumber: '2960ABCD01', recorded: '2026-01-01T00:00:00Z', sensors: [] }],
    }), parseRecordedAt).results[0]?.serialNumber).toBe('2960abcd01')
  })

  it('reads the sample time from recordedAt, and from the deprecated recorded only when recordedAt is unusable', () => {
    const recordedAtOf = (record: Record<string, unknown>) => parseSensors(JSON.stringify({
      results: [{ serialNumber: '2960000001', sensors: [], ...record }],
    }), parseRecordedAt).results[0]?.recordedAt
    const zoned = Date.parse('2026-01-01T00:05:00Z')
    const legacy = Date.parse('2026-01-01T00:00:00Z')

    expect(recordedAtOf({ recordedAt: '2026-01-01T00:05:00Z' })).toBe(zoned)
    expect(recordedAtOf({ recordedAt: '2026-01-01T00:05:00Z', recorded: '2026-01-01T00:00:00' })).toBe(zoned)
    expect(recordedAtOf({ recorded: '2026-01-01T00:00:00' })).toBe(legacy)
    expect(recordedAtOf({ recordedAt: null, recorded: '2026-01-01T00:00:00' })).toBe(legacy)
    expect(recordedAtOf({ recordedAt: 'not a time', recorded: '2026-01-01T00:00:00' })).toBe(legacy)
    expect(recordedAtOf({ recordedAt: null, recorded: null })).toBeUndefined()
  })

  it('reads the time of each value, and none when it is not known', () => {
    const recordedAt = '2026-01-01T00:05:00Z'
    const sensors = [{ sensorType: 'co2', value: 600, unit: 'ppm', recordedAt }, { sensorType: 'temp', value: 21, unit: 'c', recordedAt: null }]
    expect(parseSensors(JSON.stringify({ hasNext: false, results: [{ serialNumber: '2960000001', recordedAt, sensors }] }), parseRecordedAt).results[0]?.sensors).toEqual([
      { sensorType: 'co2', value: 600, unit: 'ppm', recordedAt: Date.parse(recordedAt) },
      { sensorType: 'temp', value: 21, unit: 'c', recordedAt: undefined },
    ])
  })

  it('rejects a body that is not the documented shape', () => {
    expect(() => parseToken(JSON.stringify({ access_token: 'bad\ntoken', expires_in: 10 }))).toThrow(ProtocolError)
    expect(() => parseAccounts('{}')).toThrow(ProtocolError)
    expect(() => parseDevices('[]')).toThrow(ProtocolError)
    expect(() => parseSensors('{"results":1}', parseRecordedAt)).toThrow(ProtocolError)
  })

  it('reads threshold ranges and skips entries that are not the documented shape', () => {
    expect(parseThresholds(JSON.stringify({
      sensorThresholds: [
        {
          sensorType: 'radonShortTermAvg',
          unit: 'bq',
          ranges: [
            { from: null, to: 100, rating: 'GOOD' },
            { from: 100, to: 150, rating: 'FAIR' },
            { from: 150, to: null, rating: 'POOR' },
            { from: 'x', to: 1, rating: 'GOOD' },
            { from: 1, to: 2 },
            7,
          ],
        },
        { sensorType: 'co2', ranges: [{ to: 800, rating: 'GOOD' }] },
        { sensorType: 'humidity', unit: 'pct' },
        { unit: 'ppm', ranges: [] },
        'x',
      ],
    }))).toEqual([
      {
        sensorType: 'radonShortTermAvg',
        unit: 'bq',
        ranges: [{ to: 100, rating: 'GOOD' }, { from: 100, to: 150, rating: 'FAIR' }, { from: 150, rating: 'POOR' }],
      },
      { sensorType: 'co2', unit: '', ranges: [{ to: 800, rating: 'GOOD' }] },
    ])
    expect(() => parseThresholds('{}')).toThrow(ProtocolError)
    expect(() => parseThresholds('[]')).toThrow(ProtocolError)
  })
})

describe('AirthingsClient', () => {
  const calls: JsonRequest[] = []

  function client(handler: (request: JsonRequest) => HttpResponse | Promise<HttpResponse>): AirthingsClient {
    calls.length = 0
    return new AirthingsClient({
      clientId: fakeClientId(),
      clientSecret: fakeClientSecret(),
      now: () => Date.parse('2026-01-01T00:00:00Z'),
      transport: async (request) => {
        calls.push(request)
        return handler(request)
      },
    })
  }

  it('sends the documented token body and bearer for the API, and does not put the secret in the URL', async () => {
    const api = client((request) => {
      if (request.url.endsWith('/token')) {
        return json(200, { access_token: 'test-token', token_type: 'Bearer', expires_in: 3600 })
      }
      if (request.url.endsWith('/accounts')) {
        return json(200, { accounts: [{ id: ACCOUNT }] })
      }
      return json(200, { devices: [] })
    })

    await api.listDevices()

    const tokenCall = calls[0]
    expect(tokenCall?.url).toBe('https://accounts-api.airthings.com/v1/token')
    expect(tokenCall?.method).toBe('POST')
    expect(tokenCall?.body).toEqual({
      grant_type: 'client_credentials',
      client_id: fakeClientId(),
      client_secret: fakeClientSecret(),
      scope: ['read:device:current_values'],
    })
    expect(tokenCall?.headers?.authorization).toBeUndefined()
    expect(tokenCall?.url.includes(fakeClientSecret())).toBe(false)
    expect(calls[1]?.headers?.authorization).toBe('Bearer test-token')
    expect(calls).toHaveLength(3)
    await api.listDevices()
    expect(calls.filter((call) => call.url.endsWith('/token'))).toHaveLength(1)
  })

  it('reports the request budget from the last response that sent it', async () => {
    const api = client((request) => {
      if (request.url.endsWith('/token')) {
        return json(200, { access_token: 'test-token', token_type: 'Bearer', expires_in: 3600 })
      }
      if (request.url.endsWith('/accounts')) {
        return json(200, { accounts: [{ id: ACCOUNT }] }, { 'x-ratelimit-remaining': '118', 'x-ratelimit-limit': '120' })
      }
      return json(200, { devices: [] }, { 'x-ratelimit-remaining': '117' })
    })

    expect(api.rateBudget()).toBeUndefined()
    await api.listDevices()

    expect(api.rateBudget()).toEqual({ remaining: 117 })
  })

  it.each([
    ['a readable list', [{ id: ACCOUNT }], [], true],
    ['a serial it does not use', [{ id: ACCOUNT }], [{ serialNumber: 'no' }], true],
    ['a record it cannot read', [{ id: ACCOUNT }], [7], false],
    ['a record with no serial', [{ id: ACCOUNT }], [{ name: 'Zone Two' }], false],
    ['an account with no id', [{ id: ACCOUNT }, {}], [], false],
  ])('says whether the device list was complete after %s', async (_label, accounts, extra, complete) => {
    const api = client((request) => {
      if (request.url.endsWith('/token')) {
        return json(200, { access_token: 'test-token', token_type: 'Bearer', expires_in: 3600 })
      }
      if (request.url.endsWith('/accounts')) {
        return json(200, { accounts })
      }
      return json(200, { devices: [{ serialNumber: '2960000001', name: 'Zone One', type: 'VIEW_PLUS', sensors: ['temp'] }, ...extra] })
    })

    await expect(api.listDevices()).resolves.toHaveLength(1)
    expect(api.deviceListComplete()).toBe(complete)
  })

  it('names the accounts whose device list was empty', async () => {
    const SECOND = '00000000-0000-0000-0000-000000000002'
    const api = client((request) => {
      if (request.url.endsWith('/token')) {
        return json(200, { access_token: 'test-token', token_type: 'Bearer', expires_in: 3600 })
      }
      if (request.url.endsWith('/accounts')) {
        return json(200, { accounts: [{ id: ACCOUNT }, { id: SECOND }] })
      }
      return json(200, { devices: request.url.includes(SECOND) ? [] : [{ serialNumber: '2960000001', name: 'Zone One', type: 'VIEW_PLUS', sensors: ['temp'] }] })
    })

    await api.listDevices()
    expect(api.emptyAccounts()).toEqual([SECOND])
  })

  it('retries once after a 401 and pages sensors', async () => {
    let devices = 0
    const api = client((request) => {
      if (request.url.endsWith('/token')) {
        return json(200, { access_token: 'test-token', token_type: 'Bearer', expires_in: 3600 })
      }
      if (request.url.endsWith('/accounts')) {
        return json(200, { accounts: [{ id: ACCOUNT }] })
      }
      if (request.url.endsWith('/devices')) {
        devices += 1
        return json(devices === 1 ? 401 : 200, { devices: [] })
      }
      if (request.url.includes('pageNumber=1')) {
        return json(200, {
          hasNext: true,
          results: [{ serialNumber: '2960000001', sensors: [{ sensorType: 'radonShortTermAvg', value: 1, unit: 'pci' }] }],
        })
      }
      return json(200, { hasNext: false, results: [] })
    })

    await expect(api.listDevices()).resolves.toEqual([])
    const batch = await api.listSamples([ACCOUNT, ACCOUNT])
    expect(batch.readings.get('2960000001')?.radonShortBq).toBe(37)
    expect(calls.filter((call) => call.url.includes('/sensors'))).toHaveLength(2)
  })

  it('reads thresholds for the serial as Airthings sent it, with the bearer and the budget', async () => {
    const api = client((request) => {
      if (request.url.endsWith('/token')) {
        return json(200, { access_token: 'test-token', token_type: 'Bearer', expires_in: 3600 })
      }
      return json(200, {
        sensorThresholds: [{ sensorType: 'co2', unit: 'ppm', ranges: [{ from: 1000, to: null, rating: 'POOR' }] }],
      }, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1767225660' })
    })

    await expect(api.listThresholds(ACCOUNT, '2960ABCD01')).resolves.toEqual([
      { sensorType: 'co2', unit: 'ppm', ranges: [{ from: 1000, rating: 'POOR' }] },
    ])
    expect(calls[1]?.method).toBe('GET')
    expect(calls[1]?.url).toBe(thresholdsUrl(ACCOUNT, '2960ABCD01'))
    expect(calls[1]?.headers?.authorization).toBe('Bearer test-token')
    await expect(api.listThresholds(ACCOUNT, '2960ABCD01')).rejects.toBeInstanceOf(RateLimitedError)
    expect(calls).toHaveLength(2)
  })

  it('stops when the hourly budget is spent', async () => {
    const api = client((request) => {
      if (request.url.endsWith('/token')) {
        return json(200, { access_token: 'test-token', token_type: 'Bearer', expires_in: 3600 })
      }
      return json(200, { results: [], hasNext: false }, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1767225660' })
    })
    await api.listSamples([ACCOUNT])
    await expect(api.listSamples([ACCOUNT])).rejects.toBeInstanceOf(RateLimitedError)
  })

  it('keeps a 15 second Retry-After on a 429', async () => {
    const api = client((request) => (
      request.url.endsWith('/token')
        ? json(200, { access_token: 'test-token', token_type: 'Bearer', expires_in: 3600 })
        : json(429, {}, { 'retry-after': '15' })
    ))
    await expect(api.listDevices()).rejects.toMatchObject({ retryAfterMs: 15_000 })
  })

  it('rejects a redirect and an empty account list', async () => {
    const redirecting = client((request) => (
      request.url.endsWith('/token')
        ? json(200, { access_token: 'test-token', token_type: 'Bearer', expires_in: 3600 })
        : json(302, {})
    ))
    await expect(redirecting.listDevices()).rejects.toThrow('Airthings account list returned 302')

    const empty = client((request) => (
      request.url.endsWith('/token')
        ? json(200, { access_token: 'test-token', token_type: 'Bearer', expires_in: 3600 })
        : json(200, { accounts: [] })
    ))
    await expect(empty.listDevices()).rejects.toBeInstanceOf(NoAccountsError)

    const denied = client(() => json(401, { access_token: 'should-not-leak' }))
    await expect(denied.listDevices()).rejects.toBeInstanceOf(AuthError)
    await expect(denied.listDevices()).rejects.not.toThrow('should-not-leak')
  })

  it('names the call that failed, without its URL', async () => {
    const timedOut = client((request) => {
      if (request.url.endsWith('/token')) {
        return json(200, { access_token: 'test-token', token_type: 'Bearer', expires_in: 3600 })
      }
      throw new ConnectionError('request timed out after 30000ms')
    })
    const error: unknown = await timedOut.listSamples([ACCOUNT]).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(ConnectionError)
    expect(describeError(error)).toBe('sensors page 1: request timed out after 30000ms')

    const missing = client((request) => (
      request.url.endsWith('/token')
        ? json(200, { access_token: 'test-token', token_type: 'Bearer', expires_in: 3600 })
        : json(404, {})
    ))
    const status: unknown = await missing.listSamples([ACCOUNT]).catch((caught: unknown) => caught)
    expect(describeError(status)).toBe('Airthings sensors page 1 returned 404')
    expect(describeError(status)).not.toContain(ACCOUNT)
  })

  it('does not let rate-limit headers from the token host block the consumer API', async () => {
    const api = client((request) => {
      if (request.url.endsWith('/token')) {
        return json(200, { access_token: 'test-token', token_type: 'Bearer', expires_in: 3600 }, {
          'x-ratelimit-remaining': '0',
          'x-ratelimit-reset': String(Date.parse('2026-01-01T01:00:00Z') / 1000),
        })
      }
      return json(200, { hasNext: false, results: [] })
    })
    await api.listSamples([ACCOUNT])
    expect(api.blockedForMs(Date.parse('2026-01-01T00:00:00Z'))).toBe(0)
    expect(api.rateBudget()).toBeUndefined()
  })

  it('waits as long as the token host asks after a 429, without blocking the consumer API', async () => {
    const api = client((request) => (
      request.url.endsWith('/token')
        ? json(429, {}, { 'retry-after': '600' })
        : json(200, { hasNext: false, results: [] })
    ))
    const error: unknown = await api.listSamples([ACCOUNT]).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(RateLimitedError)
    expect(error).toMatchObject({ retryAfterMs: 600_000 })
    expect(api.blockedForMs(Date.parse('2026-01-01T00:00:00Z'))).toBe(0)
  })

  it('names the call when a response is too large', async () => {
    const api = client((request) => {
      if (request.url.endsWith('/token')) {
        return json(200, { access_token: 'test-token', token_type: 'Bearer', expires_in: 3600 })
      }
      throw new ProtocolError('response exceeds 262144 bytes')
    })
    const error: unknown = await api.listSamples([ACCOUNT]).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(ProtocolError)
    expect(describeError(error)).toBe('sensors page 1: response exceeds 262144 bytes')
  })

  it('treats a 400 from the token endpoint as a rejected client, and a 400 elsewhere as a status', async () => {
    const invalidClient = client(() => json(400, { error: 'invalid_client' }))
    await expect(invalidClient.listDevices()).rejects.toBeInstanceOf(AuthError)

    const badRead = client((request) => (
      request.url.endsWith('/token')
        ? json(200, { access_token: 'test-token', token_type: 'Bearer', expires_in: 3600 })
        : json(400, {})
    ))
    await expect(badRead.listDevices()).rejects.toBeInstanceOf(HttpStatusError)
  })
})
