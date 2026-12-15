export function normalizeHourlyGroupBy(sql: string): string {
  return sql.replace(
    /(\bGROUP\s+BY\s+)FLOOR\s*\(\s*UNIX_TIMESTAMP\s*\(\s*((?:[A-Za-z][A-Za-z0-9_$]*\s*\.\s*)?`?[A-Za-z][A-Za-z0-9_$]*`?)\s*\)\s*\/\s*3600\s*\)/gi,
    '$1CAST(FLOOR(UNIX_TIMESTAMP($2) / 3600) * 3600 AS SIGNED)',
  );
}
