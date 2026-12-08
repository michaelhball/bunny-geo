// A phone's SQLite runs the first statement of a call and drops the rest without an error, so
// the engine refuses SQL that holds a second statement. Quoted text and comments may contain
// semicolons; a semicolon that ends the only statement is fine.
export function oneStatement(sql) {
  const code = sql.replace(/'(?:[^']|'')*'|"(?:[^"]|"")*"|--[^\n]*|\/\*[\s\S]*?\*\//g, " ");
  if (/;\s*\S/.test(code)) throw Error("The phone runs one SQL statement per call: " + sql.slice(0, 80));
  return sql;
}
