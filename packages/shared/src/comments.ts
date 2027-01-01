import { z } from 'zod';

export const COMMENT_BODY_MAX_LENGTH = 5000;
export const COMMENT_PAGE_SIZE_DEFAULT = 20;
export const COMMENT_PAGE_SIZE_MAX = 100;

function hasDisallowedControlCharacters(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    const allowedWhitespace = code === 9 || code === 10 || code === 13;
    if ((code < 32 && !allowedWhitespace) || code === 127) {
      return true;
    }
  }
  return false;
}

/**
 * Comment bodies are trimmed plain text. Control characters other than tab,
 * newline and carriage return are rejected; HTML characters are stored
 * literally and never interpreted by the API.
 */
export const commentBodySchema = z
  .string({ error: 'Comment body must be a string.' })
  .trim()
  .min(1, 'Comment body is required.')
  .max(
    COMMENT_BODY_MAX_LENGTH,
    `Comment body must be at most ${COMMENT_BODY_MAX_LENGTH} characters.`,
  )
  .refine((value) => !hasDisallowedControlCharacters(value), 'Comment body must be plain text.');

export const createCommentSchema = z
  .object({
    body: commentBodySchema,
  })
  .strict();

export const commentListQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).optional(),
    pageSize: z.coerce.number().int().min(1).max(COMMENT_PAGE_SIZE_MAX).optional(),
  })
  .strict();

export type CreateCommentInput = z.infer<typeof createCommentSchema>;
export type CommentListQuery = z.infer<typeof commentListQuerySchema>;

export interface CommentAuthorDto {
  id: string;
  name: string;
  isDemo: boolean;
}

export interface CommentDto {
  id: string;
  body: string;
  isSeeded: boolean;
  createdAt: string;
  author: CommentAuthorDto;
  issueId: string;
}
