/**
 * `executions query`: one read-only SQL statement over the session's run
 * history (`HistoryQuery`), answered as a bounded page. A statement the store
 * refuses comes back as a `ToolError` in SQLite's own words, so the model can
 * correct it; a page that stops at the row cap says so.
 */

// Third-party imports
import { Effect } from 'effect';

// Local imports
import { ToolError, type ToolResult } from '@shared/schemas';
import { HistoryQuery } from '@agent/runtime/historyQuery/HistoryQuery';
import type {
  HistoryCell,
  HistoryPage,
} from '@agent/runtime/historyQuery/childSource';
import { appendHead } from '@utils/text/appendTail';
import { formatResultCount } from '@utils/text/stringUtils';

const CELL_CHARACTER_LIMIT = 2000;

function formatCell(cell: HistoryCell): string {
  if (cell === null) return 'NULL';
  const text = String(cell).replaceAll(/\r?\n/g, '\\n').replaceAll('|', '\\|');
  const head = appendHead('', text, CELL_CHARACTER_LIMIT);
  return head.length === text.length
    ? text
    : `${head}… (${text.length - head.length} more characters; select a substr() to read them)`;
}

function formatPage(page: HistoryPage): string {
  const lines = [
    page.columns.join(' | '),
    ...page.rows.map((row) => row.map(formatCell).join(' | ')),
  ];
  if (page.rows.length === 0) lines.push('(no rows)');
  if (page.more) {
    lines.push(
      `More rows exist past these ${page.rows.length}; add LIMIT/OFFSET or a narrower WHERE to page.`,
    );
  }
  return lines.join('\n');
}

export const queryHistory = Effect.fn('ExecutionsTool.query')(function* (
  sql: string,
  params: readonly string[],
) {
  const page = yield* (yield* HistoryQuery)
    .query(sql, params)
    .pipe(
      Effect.catchTag('HistoryQueryRefused', (refused) =>
        Effect.fail(
          new ToolError(
            refused.reason === 'rejected'
              ? `SQLite rejected the query: ${refused.message}`
              : refused.message,
          ),
        ),
      ),
    );
  return {
    status: 'executed',
    output: formatPage(page),
    summary: page.more
      ? `${page.rows.length}+ rows`
      : formatResultCount(page.rows.length, 'row'),
    value: page,
  } satisfies ToolResult;
});
