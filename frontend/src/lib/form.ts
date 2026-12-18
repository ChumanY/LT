import type { DataType } from '../api/endorse';

export interface FormField {
  name: string;
  dataType: DataType;
  isRequired: boolean;
  hasDefault: boolean;
  /** Campo agregado manualmente (no viene de la plantilla). */
  custom?: boolean;
  /** Identificador estable de un campo libre, para usarlo como `key` (su nombre cambia al editarlo). */
  uid?: string;
}

let customFieldSeq = 0;

/** Crea un campo libre con identificador estable. */
export function customField(name = '', dataType: DataType = 'STRING'): FormField {
  customFieldSeq += 1;
  return { name, dataType, isRequired: false, hasDefault: false, custom: true, uid: `custom-${customFieldSeq}` };
}

/**
 * Construye el JSON plano a enviar: omite vacíos (para que apliquen los defaults
 * de la plantilla) y convierte números/booleanos según el tipo esperado.
 */
export function buildFlatPayload(fields: FormField[], values: Record<string, string>): Record<string, string | number | boolean> {
  const payload: Record<string, string | number | boolean> = {};
  for (const field of fields) {
    const raw = (values[field.name] ?? '').trim();
    if (!field.name || raw === '') continue;
    if (field.dataType === 'NUMBER' && !Number.isNaN(Number(raw))) payload[field.name] = Number(raw);
    else if (field.dataType === 'BOOLEAN' && (raw === 'true' || raw === 'false')) payload[field.name] = raw === 'true';
    else payload[field.name] = raw;
  }
  return payload;
}

/** Inversa: llena el formulario a partir de un JSON plano. */
export function valuesFromPayload(payload: Record<string, unknown>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(payload)
      .filter(([, v]) => v !== null && typeof v !== 'object')
      .map(([k, v]) => [k, String(v)]),
  );
}
