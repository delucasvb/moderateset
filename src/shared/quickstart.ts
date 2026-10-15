// Quick-start prompts can ask for values when started: `{{name}}` placeholders, e.g. `/review-mr {{MR link}}`.

const PLACEHOLDER = /\{\{\s*([^{}]+?)\s*\}\}/g

/** The values a prompt asks for, by name, in order; a name used twice is asked once. */
export const placeholders = (prompt: string) => [...new Set([...prompt.matchAll(PLACEHOLDER)].map((m) => m[1]))]

/** The prompt with every placeholder replaced by its value. */
export const fillPlaceholders = (prompt: string, values: Record<string, string>) => prompt.replace(PLACEHOLDER, (m, name: string) => values[name] ?? m)
