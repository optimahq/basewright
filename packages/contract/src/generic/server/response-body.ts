import type {
  ErrorResponse,
  Pagination,
  ResponseMetadata,
  SuccessResponse,
} from '../shared/index.js'
import type { HttpError } from './http-error.js'
import type { Reply, ReplyOptions } from './reply.js'

export function successBody<Data>(
  { data, options: { message, pagination } }: Reply<Data>,
  requestId: string,
): SuccessResponse<Data> {
  return {
    success: true,
    data,
    ...(message === undefined ? {} : { message }),
    meta: {
      ...metadata(requestId),
      ...(pagination ? { pagination: toPagination(pagination) } : {}),
    },
  }
}

export function errorBody({ code, message, details }: HttpError, requestId: string): ErrorResponse {
  return {
    success: false,
    error: { code, message, ...(details === undefined ? {} : { details }) },
    meta: metadata(requestId),
  }
}

function metadata(requestId: string): ResponseMetadata {
  return { requestId, timestamp: new Date().toISOString() }
}

function toPagination(asked: NonNullable<ReplyOptions['pagination']>): Pagination {
  const { page, size, total } = asked
  const totalPages = Math.ceil(total / size)
  return {
    page,
    size,
    total,
    totalPages,
    hasNextPage: page < totalPages,
    hasPreviousPage: page > 1,
  }
}
