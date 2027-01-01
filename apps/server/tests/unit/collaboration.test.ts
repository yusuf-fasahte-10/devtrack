import { describe, expect, it } from 'vitest';
import { ZodError } from 'zod';
import {
  COMMENT_BODY_MAX_LENGTH,
  commentBodySchema,
  commentListQuerySchema,
  createCommentSchema,
  type CommentDto,
} from '@devtrack/shared/comments';
import {
  markAllNotificationsReadSchema,
  notificationIdParamsSchema,
  notificationListQuerySchema,
  type NotificationDto,
} from '@devtrack/shared/notifications';

const UUID_A = '550e8400-e29b-41d4-a716-446655440000';
const UUID_B = '6ba7b810-9dad-11d1-80b4-00c04fd430c8';

describe('shared comment schemas', () => {
  it('trims plain-text comment bodies and accepts boundary lengths and line breaks', () => {
    expect(COMMENT_BODY_MAX_LENGTH).toBe(5000);
    expect(commentBodySchema.parse('  <b>hello</b> & "quotes"\nline2\tindented  ')).toBe(
      '<b>hello</b> & "quotes"\nline2\tindented',
    );
    expect(commentBodySchema.parse('x')).toBe('x');
    expect(commentBodySchema.parse('x'.repeat(5000))).toHaveLength(5000);
    expect(createCommentSchema.parse({ body: '  <script>not html</script>  ' })).toEqual({
      body: '<script>not html</script>',
    });
  });

  it('rejects empty, too long, non-string and control-character bodies with field errors', () => {
    for (const body of [
      '',
      '   ',
      'x'.repeat(5001),
      null,
      42,
      ['text'],
      { value: 'text' },
      'bad\u0000text',
      'bad\u0007text',
    ]) {
      const result = commentBodySchema.safeParse(body);
      expect(result.success, JSON.stringify(body)).toBe(false);
      if (!result.success) {
        expect(result.error.issues[0]?.path).toEqual([]);
        expect(result.error.issues[0]?.message.length).toBeGreaterThan(0);
      }
    }
  });

  it('strictly rejects comment input fields the server derives', () => {
    expect(() => createCommentSchema.parse({})).toThrow(ZodError);
    for (const invalid of [
      { body: 'ok', issueId: UUID_A },
      { body: 'ok', authorId: UUID_A },
      { body: 'ok', organizationId: UUID_A },
      { body: 'ok', isSeeded: true },
      { body: 'ok', createdAt: '2026-01-01T00:00:00.000Z' },
      { body: 'ok', unknown: true },
    ]) {
      expect(createCommentSchema.safeParse(invalid).success, JSON.stringify(invalid)).toBe(false);
    }
  });

  it('validates comment pagination strictly', () => {
    expect(commentListQuerySchema.parse({})).toEqual({});
    expect(commentListQuerySchema.parse({ page: '2', pageSize: '100' })).toEqual({
      page: 2,
      pageSize: 100,
    });
    for (const invalid of [
      { page: '0' },
      { page: '1.5' },
      { pageSize: '0' },
      { pageSize: '101' },
      { sort: 'createdAt' },
    ]) {
      expect(commentListQuerySchema.safeParse(invalid).success, JSON.stringify(invalid)).toBe(
        false,
      );
    }
  });

  it('exposes comment DTO shapes with author and seeded flags', () => {
    const comment: CommentDto = {
      id: UUID_A,
      body: 'hello',
      isSeeded: false,
      createdAt: '2026-01-01T00:00:00.000Z',
      author: { id: UUID_B, name: 'Ada', isDemo: false },
      issueId: UUID_B,
    };
    expect(Object.keys(comment).sort()).toEqual(
      ['author', 'body', 'createdAt', 'id', 'isSeeded', 'issueId'].sort(),
    );
  });
});

describe('shared notification schemas', () => {
  it('parses strict notification list queries including unreadOnly boolean strings', () => {
    expect(notificationListQuerySchema.parse({})).toEqual({});
    expect(
      notificationListQuerySchema.parse({
        unreadOnly: 'true',
        organizationId: UUID_A,
        page: '2',
        pageSize: '100',
      }),
    ).toEqual({
      unreadOnly: true,
      organizationId: UUID_A,
      page: 2,
      pageSize: 100,
    });
    expect(notificationListQuerySchema.parse({ unreadOnly: 'false' })).toEqual({
      unreadOnly: false,
    });

    for (const invalid of [
      { unreadOnly: 'yes' },
      { unreadOnly: '1' },
      { unreadOnly: true },
      { organizationId: 'bad' },
      { page: '0' },
      { pageSize: '101' },
      { unknown: 'x' },
    ]) {
      expect(notificationListQuerySchema.safeParse(invalid).success, JSON.stringify(invalid)).toBe(
        false,
      );
    }
  });

  it('validates notification params and read-all bodies strictly', () => {
    expect(notificationIdParamsSchema.parse({ id: UUID_A })).toEqual({ id: UUID_A });
    for (const invalid of [{ id: 'bad' }, { id: UUID_A, userId: UUID_B }, {}]) {
      expect(notificationIdParamsSchema.safeParse(invalid).success, JSON.stringify(invalid)).toBe(
        false,
      );
    }

    expect(markAllNotificationsReadSchema.parse({})).toEqual({});
    expect(markAllNotificationsReadSchema.parse({ organizationId: UUID_A })).toEqual({
      organizationId: UUID_A,
    });
    for (const invalid of [
      { organizationId: 'bad' },
      { organizationId: null },
      { userId: UUID_A },
      { unknown: true },
    ]) {
      expect(
        markAllNotificationsReadSchema.safeParse(invalid).success,
        JSON.stringify(invalid),
      ).toBe(false);
    }
  });

  it('exposes notification DTO fields for links and read state', () => {
    const notification: NotificationDto = {
      id: UUID_A,
      type: 'comment_added',
      title: 'New comment on DEV-1',
      body: 'Ada commented on "Fix login": hello',
      readAt: null,
      isSeeded: true,
      createdAt: '2026-01-01T00:00:00.000Z',
      organizationId: UUID_B,
      actor: { id: UUID_A, name: 'Ada' },
      issue: { id: UUID_B, identifier: 'DEV-1', title: 'Fix login' },
      project: { id: UUID_A, key: 'DEV', name: 'Developer Portal' },
    };
    expect(Object.keys(notification).sort()).toEqual(
      [
        'actor',
        'body',
        'createdAt',
        'id',
        'isSeeded',
        'issue',
        'organizationId',
        'project',
        'readAt',
        'title',
        'type',
      ].sort(),
    );
  });
});
