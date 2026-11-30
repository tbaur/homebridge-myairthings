/**
 * Copyright (c) 2026 tbaur
 *
 * Licensed under the Apache License, Version 2.0
 * See LICENSE file for full license text
 *
 * @fileoverview Keeping the client secret and access token out of logs.
 *
 * Patterns match the shape of a credential, so the secret does not have to
 * be passed to every log site.
 */

import { MAX_LOG_FIELD_LENGTH } from '../settings'

export const REDACTED = '[redacted]'

const SECRET_FIELDS = [
  'client_secret',
  'clientSecret',
  'client_id',
  'clientId',
  'access_token',
  'accessToken',
  'refresh_token',
]

const KEYED = new RegExp(`("?(?:${SECRET_FIELDS.join('|')})"?\\s*[:=]\\s*)"?[^\\s"',}&]+"?`, 'gi')

/** An authorization header or field: the scheme, if any, and the credential after it. */
const AUTHORIZATION = /("?authorization"?\s*[:=]\s*)"?(?:[A-Za-z]+\s+)?[^\s"',}&]+"?/gi

/**
 * A scheme followed by something that looks like a credential: eight or more
 * characters with a digit or symbol in them, or a long run of letters. A
 * word after "Bearer" or "Basic" is ordinary text, such as a monitor named
 * "Basic Sensor", and stays.
 */
const BEARER = /\bBearer\s+(?:(?=[A-Za-z]*[0-9._~+/-])[A-Za-z0-9._~+/-]{8,}|[A-Za-z]{16,})=*/gi

const BASIC = /\bBasic\s+(?:(?=[A-Za-z]*[0-9+/])[A-Za-z0-9+/]{8,}|[A-Za-z]{16,})={0,2}/gi

/** A JWT: three base64url segments. */
const JWT = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+/g

const CONTROL = /[\u0000-\u001F\u007F]/g

function replaceAll(value: string, patterns: readonly RegExp[]): string {
  let result = value
  for (const pattern of patterns) {
    pattern.lastIndex = 0
    result = result.replace(pattern, (_match: string, prefix: unknown) => (
      typeof prefix === 'string' ? `${prefix}${REDACTED}` : REDACTED
    ))
  }
  return result
}

/** Remove a secret that sits next to its field name. Safe on our own log lines. */
export function redactSecrets(value: string): string {
  return replaceAll(value, [AUTHORIZATION, KEYED, BEARER, BASIC, JWT])
}

/**
 * Remove secrets from text that came from outside the plugin.
 *
 * Same patterns. Kept separate so a later, stricter pass on foreign text
 * does not have to apply to every line we write ourselves.
 */
export function redactExternal(value: string): string {
  return redactSecrets(value)
}

/** Make an untrusted string safe to place in one log line. */
export function forLog(value: unknown): string {
  const text = typeof value === 'string' ? value : String(value)
  const sanitized = redactSecrets(text).replace(CONTROL, '\uFFFD')
  return sanitized.length > MAX_LOG_FIELD_LENGTH
    ? `${sanitized.slice(0, MAX_LOG_FIELD_LENGTH)}\u2026`
    : sanitized
}
