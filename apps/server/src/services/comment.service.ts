import type { CommentDto, CommentListQuery, CreateCommentInput } from '@devtrack/shared/comments';
import { ACTIVITY_TYPES, NOTIFICATION_TYPES } from '@devtrack/shared/issues';
import type { Prisma, PrismaClient } from '../generated/prisma/client.js';
import { NotFoundError, ProjectArchivedError } from '../lib/errors.js';
import type { IssueAccess } from './issue.service.js';

export interface CommentListResult {
  items: CommentDto[];
  meta: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
}

export interface CommentService {
  listComments(context: IssueAccess, query: CommentListQuery): Promise<CommentListResult>;
  createComment(
    context: IssueAccess,
    actorId: string,
    input: CreateCommentInput,
  ): Promise<CommentDto>;
}

export interface CommentServiceDependencies {
  prisma: PrismaClient;
}

const commentInclude = {
  author: { select: { id: true, name: true, isDemo: true } },
} satisfies Prisma.CommentInclude;

type CommentRecord = Prisma.CommentGetPayload<{ include: typeof commentInclude }>;

function isProjectArchived(project: { status: string; archivedAt: Date | null }): boolean {
  return project.status === 'ARCHIVED' || project.archivedAt !== null;
}

function toCommentDto(comment: CommentRecord): CommentDto {
  return {
    id: comment.id,
    body: comment.body,
    isSeeded: comment.isSeeded,
    createdAt: comment.createdAt.toISOString(),
    author: {
      id: comment.author.id,
      name: comment.author.name,
      isDemo: comment.author.isDemo,
    },
    issueId: comment.issueId,
  };
}

function createPreview(body: string): string {
  const singleLine = body.replace(/\s+/g, ' ').trim();
  return singleLine.length <= 140 ? singleLine : `${singleLine.slice(0, 137)}...`;
}

export function createCommentService({ prisma }: CommentServiceDependencies): CommentService {
  return {
    async listComments(context, query) {
      const page = query.page ?? 1;
      const pageSize = query.pageSize ?? 20;
      const where: Prisma.CommentWhereInput = {
        issueId: context.issue.id,
        organizationId: context.issue.organizationId,
      };

      const [comments, total] = await prisma.$transaction([
        prisma.comment.findMany({
          where,
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          skip: (page - 1) * pageSize,
          take: pageSize,
          include: commentInclude,
        }),
        prisma.comment.count({ where }),
      ]);

      return {
        items: comments.map(toCommentDto),
        meta: {
          page,
          pageSize,
          total,
          totalPages: total === 0 ? 0 : Math.ceil(total / pageSize),
        },
      };
    },

    async createComment(context, actorId, input) {
      if (isProjectArchived(context.access.project)) {
        throw new ProjectArchivedError();
      }

      const created = await prisma.$transaction(
        async (tx) => {
          // Lock the issue row so archive/delete and comment creation serialize;
          // re-read the project inside the transaction for the archived guard.
          const lockedRows = await tx.$queryRaw<
            Array<{
              id: string;
              projectId: string;
              reporterId: string;
              assigneeId: string | null;
              number: number;
              title: string;
            }>
          >`
            SELECT "id", "projectId", "reporterId", "assigneeId", "number", "title"
            FROM "Issue"
            WHERE "id" = ${context.issue.id}::uuid AND "deletedAt" IS NULL
            FOR UPDATE
          `;
          const locked = lockedRows[0];
          if (!locked) {
            throw new NotFoundError('Issue not found.');
          }

          const projectRow = await tx.project.findUnique({
            where: { id: locked.projectId },
            select: {
              id: true,
              organizationId: true,
              key: true,
              status: true,
              archivedAt: true,
            },
          });
          if (!projectRow) {
            throw new NotFoundError('Issue not found.');
          }
          if (isProjectArchived(projectRow)) {
            throw new ProjectArchivedError();
          }

          const comment = await tx.comment.create({
            data: {
              organizationId: projectRow.organizationId,
              issueId: locked.id,
              authorId: actorId,
              body: input.body,
              isSeeded: false,
            },
            include: commentInclude,
          });

          const identifier = `${projectRow.key}-${locked.number}`;
          const preview = createPreview(input.body);

          await tx.activity.create({
            data: {
              organizationId: projectRow.organizationId,
              projectId: projectRow.id,
              issueId: locked.id,
              actorId,
              type: ACTIVITY_TYPES.COMMENT_ADDED,
              metadata: {
                identifier,
                commentId: comment.id,
                preview,
              },
              isSeeded: false,
            },
          });

          const recipientIds = new Set<string>();
          recipientIds.add(locked.reporterId);
          if (locked.assigneeId) {
            recipientIds.add(locked.assigneeId);
          }
          const otherCommenters = await tx.comment.findMany({
            where: { issueId: locked.id, authorId: { not: actorId } },
            distinct: ['authorId'],
            select: { authorId: true },
          });
          for (const commenter of otherCommenters) {
            recipientIds.add(commenter.authorId);
          }
          recipientIds.delete(actorId);

          if (recipientIds.size > 0) {
            const actor = await tx.user.findUnique({
              where: { id: actorId },
              select: { name: true },
            });
            const actorName = actor?.name ?? 'Someone';
            await tx.notification.createMany({
              data: [...recipientIds].map((userId) => ({
                organizationId: projectRow.organizationId,
                userId,
                actorId,
                issueId: locked.id,
                projectId: projectRow.id,
                type: NOTIFICATION_TYPES.COMMENT_ADDED,
                title: `New comment on ${identifier}`,
                body: `${actorName} commented on "${locked.title}": ${preview}`,
                isSeeded: false,
              })),
            });
          }

          return comment;
        },
        { maxWait: 30_000, timeout: 60_000 },
      );

      return toCommentDto(created);
    },
  };
}
