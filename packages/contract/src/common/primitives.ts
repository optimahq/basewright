import { z } from 'zod'

export const uuidParamSchema = z.uuid()

export const nonEmptyStringSchema = z.string().trim().min(1)
