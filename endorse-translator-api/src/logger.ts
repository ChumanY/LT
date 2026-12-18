/**
 * Log estructurado en una línea JSON. Cloud Logging (Cloud Run) toma el campo
 * `severity` y deja el resto como campos consultables.
 *
 * Nunca se registran payloads, headers ni tokens: solo el contexto necesario
 * para diagnosticar (ruta, método, código de error).
 */
export interface LogFields {
  message: string;
  [key: string]: unknown;
}

export function logError(event: string, fields: LogFields): void {
  console.error(JSON.stringify({ severity: 'ERROR', event, ...fields }));
}
