/**
 * Saving the current project in this browser's local storage (never on a server). Everything read
 * back is checked with Zod; anything missing, old or corrupt is ignored and the app starts clean.
 */

import { z } from 'zod';
import type { Brief, BriefEdits } from './brief';
import type { Choice, Message } from './project';
import type { SentQuestion } from './reply';

export const STORAGE_KEY = 'briefready.project.v1';

const DecisionRefSchema = z.union([z.number().int().min(1).max(12), z.literal('other')]);

const PointSchema = z.object({
  id: z.string(),
  label: z.enum(['Confirmed', 'Unclear', 'Excluded']),
  decision: DecisionRefSchema,
  statement: z.string(),
  quote: z.string(),
  reason: z.string().optional(),
  question: z.string().optional(),
  source: z.enum(['rule', 'ai']),
  sticky: z.boolean().optional(),
  warning: z.boolean().optional(),
  drop: z.boolean().optional(),
  business: z.boolean().optional(),
  msg: z.number().int().min(0).max(5).optional(),
  answer: z.number().int().min(1).optional(),
  finish: z.string().optional(),
});

const SentSchema = z.object({ text: z.string(), decision: DecisionRefSchema.nullable(), pointId: z.string().optional(), finish: z.string().optional() });

const NoticeSchema = z.object({ text: z.string(), warn: z.boolean().optional(), retry: z.boolean().optional(), pending: z.boolean().optional() });

const MessageSchema = z.object({
  index: z.number().int().min(0).max(5),
  input: z.string().max(20000),
  text: z.string().max(20000),
  clientName: z.string().nullable(),
  points: z.array(PointSchema).max(300),
  ignored: z.array(z.string()),
  mode: z.enum(['rules', 'ai']),
  notices: z.array(NoticeSchema),
  sent: z.array(SentSchema).optional(),
  numbered: z.boolean().optional(),
});

const ItemSchema = z.object({
  id: z.string(),
  text: z.string(),
  included: z.boolean(),
  pointIds: z.array(z.string()),
  decision: DecisionRefSchema.optional(),
  pointId: z.string().optional(),
});

const BriefSchema = z.object({
  title: z.string(),
  titleSuggestion: z.string().optional(),
  fields: z.array(
    z.object({
      key: z.string(),
      decision: DecisionRefSchema,
      label: z.string(),
      value: z.string(),
      pointIds: z.array(z.string()),
      suggestion: z.string().optional(),
    }),
  ),
  deliverables: z.array(ItemSchema),
  notIncluded: z.array(ItemSchema),
  questions: z.array(ItemSchema),
});

const EditsSchema = z.object({
  title: z.boolean().optional(),
  fields: z.array(z.string()),
  deliverables: z.boolean().optional(),
  notIncluded: z.boolean().optional(),
});

const ProjectSchema = z.object({
  messages: z
    .array(MessageSchema)
    .min(1)
    .max(6)
    .refine((ms) => ms.every((m, i) => m.index === i), 'messages out of order'),
  choices: z.record(z.string(), z.enum(['old', 'new'])),
  sent: z.array(SentSchema).nullable(),
  brief: BriefSchema,
  autoBrief: BriefSchema,
  edits: EditsSchema,
  /** Include finish lines in the copied message: null follows the default (once every blocker is settled). */
  includeFinish: z.boolean().nullable().optional(),
});

const SavedSchema = z.object({
  v: z.literal(1),
  input: z.string().transform((s) => s.slice(0, MAX_SAVED_INPUT)),
  privateMode: z.boolean(),
  chosenClient: z.string().nullable(),
  project: ProjectSchema.nullable(),
});

/** The request box may hold a longer paste than can be reviewed; it must never cost the saved project. */
const MAX_SAVED_INPUT = 20000;

export interface SavedProject {
  messages: Message[];
  choices: Record<string, Choice>;
  /** The questions as last copied (numbered replies are matched to these). */
  sent: SentQuestion[] | null;
  brief: Brief;
  /** The brief as last built from the review, before the user's edits. */
  autoBrief: Brief;
  edits: BriefEdits;
  includeFinish?: boolean | null;
}

export interface SavedState {
  v: 1;
  input: string;
  privateMode: boolean;
  chosenClient: string | null;
  project: SavedProject | null;
}

/** Parse saved JSON. Returns null (start clean) for anything that is not a valid saved state. */
export function parseSaved(raw: string | null): SavedState | null {
  if (!raw) return null;
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return null;
  }
  const parsed = SavedSchema.safeParse(json);
  return parsed.success ? (parsed.data as SavedState) : null;
}

/** Read the saved state from local storage; corrupt data is removed. Never throws. */
export function loadState(storage: Pick<Storage, 'getItem' | 'removeItem'> | undefined = safeStorage()): SavedState | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(STORAGE_KEY);
    const state = parseSaved(raw);
    if (raw && !state) storage.removeItem(STORAGE_KEY);
    return state;
  } catch {
    return null;
  }
}

/** Save the state; returns false when storage is unavailable or full. Never throws. */
export function saveState(state: SavedState, storage: Pick<Storage, 'setItem'> | undefined = safeStorage()): boolean {
  if (!storage) return false;
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify({ ...state, input: state.input.slice(0, MAX_SAVED_INPUT) }));
    return true;
  } catch {
    return false;
  }
}

export function clearState(storage: Pick<Storage, 'removeItem'> | undefined = safeStorage()): void {
  try {
    storage?.removeItem(STORAGE_KEY);
  } catch {
    // nothing to do
  }
}

function safeStorage(): Storage | undefined {
  try {
    return typeof window !== 'undefined' ? window.localStorage : undefined;
  } catch {
    return undefined;
  }
}
