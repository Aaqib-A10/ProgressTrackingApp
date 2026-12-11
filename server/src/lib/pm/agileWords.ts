/** The four kinds of task, and how each is said. Kept apart from agile.ts so code with no database (the ticket brief) can use it. */
export const TASK_TYPES = ['TASK', 'STORY', 'BUG', 'EPIC'] as const
export type TaskType = (typeof TASK_TYPES)[number]
export const TYPE_WORD: Record<string, string> = { TASK: 'Task', STORY: 'Story', BUG: 'Bug', EPIC: 'Epic' }
