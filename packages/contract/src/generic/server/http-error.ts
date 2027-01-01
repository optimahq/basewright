import { STATUS_CODES } from 'node:http'

export type HttpErrorOptions = {
  status: number
  /** One of the project's error codes: what a client branches on. */
  code: string
  /** For people. The name of the status when left out. */
  message?: string
  /** Sent as they are, so nothing private goes in them. */
  details?: unknown
}

/** Thrown to answer a request with this error. The client sees everything in it. */
export class HttpError extends Error {
  override readonly name = 'HttpError'
  readonly status: number
  readonly code: string
  readonly details: unknown

  constructor({ status, code, message, details }: HttpErrorOptions) {
    super(message ?? STATUS_CODES[status] ?? 'Error')
    this.status = status
    this.code = code
    this.details = details
  }
}
