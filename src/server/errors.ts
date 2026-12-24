import '@tanstack/react-start/server-only'

export { ValidationError } from './fields.ts'
export class NotFoundError extends Error { status = 404 }
export class ForbiddenError extends Error { status = 403 }
