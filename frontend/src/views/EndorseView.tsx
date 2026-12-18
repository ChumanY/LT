import { useEffect, useMemo, useState } from 'react';
import { endorseApi, type TemplateSummary } from '../api/endorse';
import { ApiError } from '../api/http';
import ApiErrorAlert from '../components/ApiErrorAlert';
import JsonViewer from '../components/JsonViewer';
import { ENDORSE_EXAMPLE } from '../examples';
import { buildFlatPayload, customField, type FormField, valuesFromPayload } from '../lib/form';

type Mode = 'form' | 'json';
type Values = Record<string, string>;

const keyOf = (t: { productCode: string; endorsementTypeCode: string }) => `${t.productCode}|${t.endorsementTypeCode}`;
const toApiError = (e: unknown) => (e instanceof ApiError ? e : new ApiError(0, 'UNKNOWN', String(e)));
const inputType = (f: FormField) => (f.dataType === 'DATE' ? 'date' : f.dataType === 'NUMBER' ? 'number' : 'text');
const isSelector = (name: string) => name === 'producto' || name === 'tipoEndoso';
/** Clave estable de cada campo del formulario: el nombre de un campo libre cambia al editarlo. */
const fieldKey = (f: FormField) => f.uid ?? f.name;

export default function EndorseView() {
  const [templates, setTemplates] = useState<TemplateSummary[]>([]);
  const [selectedKey, setSelectedKey] = useState('');
  const [fields, setFields] = useState<FormField[]>([]);
  const [values, setValues] = useState<Values>({});
  const [mode, setMode] = useState<Mode>('form');
  const [jsonText, setJsonText] = useState('');
  const [jsonError, setJsonError] = useState('');

  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<Record<string, unknown> | null>(null);
  const [meta, setMeta] = useState<{ status: number; durationMs: number; templateVersion: string | null } | null>(null);
  const [error, setError] = useState<ApiError | null>(null);

  /** Mensaje de error del 422 por campo, para mostrarlo junto a su input. */
  const fieldErrors = useMemo(
    () => new Map((error?.details ?? []).map((d) => [d.field ?? d.path ?? '', d.message])),
    [error],
  );
  const editableFields = fields.filter((f) => !isSelector(f.name));

  useEffect(() => {
    let cancelled = false;
    async function loadTemplates(): Promise<void> {
      try {
        const { data } = await endorseApi.templates();
        if (cancelled) return;
        setTemplates(data);
        if (data.length) await selectTemplate(keyOf(data[0]));
      } catch (e) {
        if (!cancelled) setError(toApiError(e));
      }
    }
    void loadTemplates();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Carga la plantilla y genera el formulario a partir de sus campos esperados. */
  async function selectTemplate(key: string, nextValues?: Values) {
    setSelectedKey(key);
    const [product, type] = key.split('|');
    try {
      const { data } = await endorseApi.template(product, type);
      setFields((prev) => [...data.expectedInput, ...prev.filter((f) => f.custom)]);
      setValues((prev) => ({ ...(nextValues ?? prev), producto: product, tipoEndoso: type }));
    } catch (e) {
      setError(toApiError(e));
    }
  }

  async function loadExample() {
    const key = `${ENDORSE_EXAMPLE.producto}|${ENDORSE_EXAMPLE.tipoEndoso}`;
    const exampleValues = valuesFromPayload(ENDORSE_EXAMPLE);
    if (templates.some((t) => keyOf(t) === key)) await selectTemplate(key, exampleValues);
    else setValues(exampleValues);
    if (mode === 'json') setJsonText(JSON.stringify(ENDORSE_EXAMPLE, null, 2));
  }

  function clearValues() {
    const [product, type] = selectedKey.split('|');
    const cleared = { producto: product, tipoEndoso: type };
    setValues(cleared);
    if (mode === 'json') setJsonText(JSON.stringify(cleared, null, 2));
  }

  const setValue = (name: string, value: string) => setValues((prev) => ({ ...prev, [name]: value }));

  function addCustomField() {
    setFields((prev) => [...prev, customField()]);
  }

  function removeField(field: FormField) {
    setFields((prev) => prev.filter((f) => f !== field));
  }

  function renameCustom(field: FormField, name: string) {
    const newName = name.trim();
    setValues((prev) => {
      const { [field.name]: value, ...rest } = prev;
      return value !== undefined ? { ...rest, [newName]: value } : rest;
    });
    setFields((prev) => prev.map((f) => (f === field ? { ...f, name: newName } : f)));
  }

  function switchMode(next: Mode) {
    if (next === mode) return;
    if (next === 'json') {
      setJsonText(JSON.stringify(buildFlatPayload(fields, values), null, 2));
    } else {
      try {
        const parsed = JSON.parse(jsonText) as Record<string, unknown>;
        setValues(valuesFromPayload(parsed));
        const missing = Object.keys(parsed).filter((k) => !fields.some((f) => f.name === k));
        setFields((prev) => [
          ...prev,
          ...missing.map((k) => customField(k, typeof parsed[k] === 'number' ? 'NUMBER' : 'STRING')),
        ]);
        setJsonError('');
      } catch {
        setJsonError('JSON inválido: corrígelo antes de volver al formulario.');
        return;
      }
    }
    setMode(next);
  }

  function buildPayload(): Record<string, unknown> | null {
    if (mode === 'form') return buildFlatPayload(fields, values);
    try {
      setJsonError('');
      return JSON.parse(jsonText);
    } catch {
      setJsonError('El JSON de entrada no es válido.');
      return null;
    }
  }

  async function translate() {
    const payload = buildPayload();
    if (!payload) return;
    setLoading(true);
    setError(null);
    setResult(null);
    setMeta(null);
    try {
      const res = await endorseApi.translate(payload);
      setResult(res.data);
      setMeta({ status: res.status, durationMs: res.durationMs, templateVersion: res.headers.get('X-Template-Version') });
    } catch (e) {
      setError(toApiError(e));
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      <h1>Traductor de endosos</h1>
      <p className="lead">
        Envía el JSON plano del endoso; el servicio aplica la plantilla configurada en BD para el producto y tipo de endoso
        (orden, etiquetas de <code>dynamicData</code>, eventos y valores por defecto) y devuelve el JSON para el core.
      </p>

      <div className="grid-2">
        <section className="card">
          <div className="card-header">
            <h2>Datos de entrada</h2>
            <div className="tabs" role="group" aria-label="Modo de entrada">
              <button className={mode === 'form' ? 'active' : ''} aria-pressed={mode === 'form'} onClick={() => switchMode('form')}>
                Formulario
              </button>
              <button className={mode === 'json' ? 'active' : ''} aria-pressed={mode === 'json'} onClick={() => switchMode('json')}>
                JSON
              </button>
            </div>
          </div>
          <div className="card-body stack">
            <div>
              <label htmlFor="tpl">Plantilla (producto · tipo de endoso)</label>
              <select id="tpl" value={selectedKey} onChange={(e) => selectTemplate(e.target.value)}>
                {templates.map((t) => (
                  <option key={t.id} value={keyOf(t)}>
                    {t.productDescription} · {t.endorsementTypeDescription} (v{t.version})
                  </option>
                ))}
              </select>
            </div>
            <div className="row wrap">
              <button className="small secondary" onClick={loadExample}>Cargar ejemplo del reto</button>
              <button className="small ghost" onClick={clearValues}>Limpiar</button>
              <span className="spacer" />
              <span className="pill muted">
                <span className="req">*</span> obligatorio · campos vacíos usan el default
              </span>
            </div>

            {mode === 'form' ? (
              <>
                <div className="fields">
                  {editableFields.map((f) => {
                    const inputId = `f-${fieldKey(f)}`;
                    const fieldError = f.name ? fieldErrors.get(f.name) : undefined;
                    return (
                      <div key={fieldKey(f)}>
                        {f.custom ? (
                          <div className="row" style={{ marginBottom: 4 }}>
                            <input
                              defaultValue={f.name}
                              placeholder="nombreCampo"
                              aria-label="Nombre del campo libre"
                              style={{ padding: '2px 6px', fontSize: 12 }}
                              onBlur={(e) => renameCustom(f, e.target.value)}
                            />
                            <button
                              className="icon"
                              title="Quitar campo"
                              aria-label={`Quitar campo ${f.name || 'libre'}`}
                              onClick={() => removeField(f)}
                            >
                              ✕
                            </button>
                          </div>
                        ) : (
                          <label htmlFor={inputId}>
                            {f.name}
                            {f.isRequired && <span className="req"> *</span>}
                            <span className="field-meta">
                              {f.dataType}
                              {f.hasDefault ? ' · default' : ''}
                            </span>
                          </label>
                        )}
                        <input
                          id={inputId}
                          type={inputType(f)}
                          value={values[f.name] ?? ''}
                          onChange={(e) => setValue(f.name, e.target.value)}
                          aria-label={f.custom ? `Valor de ${f.name || 'campo libre'}` : undefined}
                          aria-required={f.isRequired}
                          aria-invalid={fieldError !== undefined}
                          aria-describedby={fieldError !== undefined ? `${inputId}-error` : undefined}
                          className={fieldError !== undefined ? 'invalid' : ''}
                          placeholder={f.hasDefault ? '(usa default de la plantilla)' : ''}
                          disabled={f.custom && !f.name}
                        />
                        {fieldError !== undefined && (
                          <small id={`${inputId}-error`} className="field-error">
                            ⚠ {fieldError}
                          </small>
                        )}
                      </div>
                    );
                  })}
                </div>
                <button className="small ghost" onClick={addCustomField}>+ Agregar campo libre</button>
              </>
            ) : (
              <textarea
                rows={18}
                spellCheck={false}
                aria-label="JSON de entrada"
                value={jsonText}
                onChange={(e) => setJsonText(e.target.value)}
              />
            )}
            {jsonError && <div className="alert error" role="alert">{jsonError}</div>}

            <button disabled={loading || !selectedKey} style={{ width: '100%' }} onClick={translate}>
              {loading ? 'Traduciendo…' : 'Traducir endoso'}
            </button>
          </div>
        </section>

        <section className="card">
          <div className="card-header">
            <h2>JSON para el core</h2>
            <div className="row">
              {meta && <span className="pill ok">{meta.status} OK · {meta.durationMs} ms</span>}
              {meta?.templateVersion && <span className="pill">plantilla v{meta.templateVersion}</span>}
              {error && <span className="pill err">{error.status || 'red'}</span>}
            </div>
          </div>
          <div className="card-body">
            {error ? (
              <ApiErrorAlert error={error} />
            ) : result ? (
              <JsonViewer value={result} />
            ) : (
              <div className="empty">
                Completa los datos y presiona <strong>Traducir endoso</strong>.
              </div>
            )}
          </div>
        </section>
      </div>
    </>
  );
}
