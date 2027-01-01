import type { Pagination } from '../shared/index.js'

export type ReplyOptions = {
  /** 200 when left out. */
  status?: number
  message?: string
  /** Of a list: the page that was asked for, and how many items there are in all. */
  pagination?: Pick<Pagination, 'page' | 'size' | 'total'>
}

export class Reply<Data = unknown> {
  readonly data: Data
  readonly options: ReplyOptions

  constructor(data: Data, options: ReplyOptions) {
    this.data = data
    this.options = options
  }
}

/** What a handler returns to send more than its data. */
export function reply<Data>(data: Data, options: ReplyOptions): Reply<Data> {
  return new Reply(data, options)
}
