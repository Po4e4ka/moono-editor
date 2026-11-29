import { z } from 'zod';

const filePath = z.string().min(1).max(4096).describe('File path relative to the open workspace root.');
const line = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);

export const actions = {
  show_file: {
    schema: z.object({ path: filePath, start_line: line.optional(), end_line: line.optional() }).strict(),
    description: 'Open a workspace file in the connected Moono Editor window. Optionally select an inclusive 1-based line range.',
  },
  add_comment: {
    schema: z.object({
      path: filePath,
      line,
      text: z.string().trim().min(1).max(8000),
      expected_sha256: z.string().regex(/^[0-9a-f]{64}$/).describe('Lowercase SHA-256 of the exact saved bytes used to select the line.'),
      operation_id: z.uuid().optional().describe('Reuse the operation ID from an interrupted reply when retrying the same comment.'),
    }).strict(),
    description: 'Open a file and attach a local Codex comment to a 1-based line without editing the file. Read the bytes once and derive both the line and SHA-256 from that snapshot. If the file has changed, reread it before choosing the line again.',
  },
};
