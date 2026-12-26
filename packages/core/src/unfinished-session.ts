import { z } from "zod";

import {
  agentSessionSchema,
  agentStatusSchema,
  identityStringSchema,
  timestampSchema,
  toolNameSchema,
} from "./schemas.js";

export const workSnapshotSchema = z
  .object({
    scopes: z.array(
      z
        .object({
          /** Absent for the session's main agent. */
          id: identityStringSchema.optional(),
          settledAt: timestampSchema,
          calls: z.array(
            z
              .object({
                id: identityStringSchema,
                openedAt: timestampSchema,
                toolName: toolNameSchema.optional(),
              })
              .strict(),
          ),
          waits: z.array(
            z
              .object({
                candidates: z.array(identityStringSchema),
                clearedByNextTool: z.boolean(),
                narrowed: z.boolean(),
                requestedAt: timestampSchema,
                toolName: toolNameSchema.optional(),
              })
              .strict(),
          ),
        })
        .strict(),
    ),
    /** Open calls that may own a prompt whose agent is unknown. */
    observed: z
      .array(
        z
          .object({
            scopeId: identityStringSchema.optional(),
            callId: identityStringSchema,
          })
          .strict(),
      )
      .optional(),
    signals: z.enum(["batched", "coarse"]).optional(),
  })
  .strict();

/**
 * The least needed to keep an unfinished session correct across a restart.
 * Titles derived from prompts, messages and error text are not part of it.
 */
export const unfinishedSessionSchema = z
  .object({
    session: agentSessionSchema.pick({
      sessionKey: true,
      sessionId: true,
      source: true,
      surface: true,
      projectPath: true,
      workspaceName: true,
      lastEventAt: true,
      remoteAlias: true,
    }),
    turn: z
      .object({
        status: agentStatusSchema,
        updatedAt: timestampSchema,
        startedAt: timestampSchema.optional(),
        completedAt: timestampSchema.optional(),
      })
      .strict(),
    work: workSnapshotSchema,
  })
  .strict();

export type WorkSnapshot = z.infer<typeof workSnapshotSchema>;
export type UnfinishedSession = z.infer<typeof unfinishedSessionSchema>;
