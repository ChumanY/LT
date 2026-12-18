import { useMemo, useState } from 'react';
import { ApiError } from '../api/http';
import { type Graph, type RouteAssignment, routesApi } from '../api/routes';
import ApiErrorAlert from '../components/ApiErrorAlert';
import GraphView from '../components/GraphView';
import JsonViewer from '../components/JsonViewer';
import { ROUTES_EXAMPLE } from '../examples';
import { graphNodes } from '../lib/graph';

const toApiError = (e: unknown) => (e instanceof ApiError ? e : new ApiError(0, 'UNKNOWN', String(e)));

/** El grafo se edita como JSON (mismo formato del API) y se valida en vivo. */
function parseGraph(text: string): Graph | null {
  try {
    const parsed = JSON.parse(text);
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export default function RoutesView() {
  const [graphText, setGraphText] = useState(JSON.stringify(ROUTES_EXAMPLE.graph, null, 2));
  const [graph, setGraph] = useState<Graph>(ROUTES_EXAMPLE.graph);
  const [graphError, setGraphError] = useState('');
  const [accident, setAccident] = useState(ROUTES_EXAMPLE.accidentLocation);
  const [depots, setDepots] = useState<string[]>([...ROUTES_EXAMPLE.depots]);
  const [sendGraph, setSendGraph] = useState(true);

  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<RouteAssignment | null>(null);
  const [durationMs, setDurationMs] = useState(0);
  const [error, setError] = useState<ApiError | null>(null);

  const nodes = useMemo(() => graphNodes(graph), [graph]);

  function updateGraphText(text: string) {
    setGraphText(text);
    const parsed = parseGraph(text);
    if (parsed) {
      setGraph(parsed);
      setGraphError('');
      setResult(null);
      const parsedNodes = graphNodes(parsed);
      if (!parsedNodes.includes(accident)) setAccident(parsedNodes[0] ?? '');
    } else {
      setGraphError('JSON de grafo inválido: { "Distrito": { "Vecino": distancia } }');
    }
  }

  function changeAccident(value: string) {
    setAccident(value);
    setResult(null);
  }

  function toggleDepot(n: string) {
    setDepots((prev) => (prev.includes(n) ? prev.filter((d) => d !== n) : [...prev, n]));
    setResult(null);
  }

  function loadExample() {
    updateGraphText(JSON.stringify(ROUTES_EXAMPLE.graph, null, 2));
    setAccident(ROUTES_EXAMPLE.accidentLocation);
    setDepots([...ROUTES_EXAMPLE.depots]);
    setSendGraph(true);
  }

  async function loadServerGraph() {
    setError(null);
    try {
      const { data } = await routesApi.defaultGraph();
      updateGraphText(JSON.stringify(data.graph, null, 2));
      setDepots((prev) => prev.filter((d) => data.nodes.includes(d)));
    } catch (e) {
      setError(toApiError(e));
    }
  }

  async function compute() {
    setLoading(true);
    setError(null);
    setResult(null);
    try {
      const res = await routesApi.optimal({ accidentLocation: accident, depots, ...(sendGraph ? { graph } : {}) });
      setResult(res.data);
      setDurationMs(res.durationMs);
    } catch (e) {
      setError(toApiError(e));
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      <h1>Rutas óptimas de grúas</h1>
      <p className="lead">
        Calcula con Dijkstra (multi-origen) la base de grúas más cercana al siniestro y la ruta más corta. El grafo puede
        enviarse en la solicitud o usar la red de Lima configurada en el servidor.
      </p>

      <div className="grid-2">
        <section className="card">
          <div className="card-header">
            <h2>Datos de entrada</h2>
            <div className="row">
              <button className="small secondary" onClick={loadExample}>Ejemplo del reto</button>
              <button className="small ghost" onClick={loadServerGraph}>Red de Lima (servidor)</button>
            </div>
          </div>
          <div className="card-body stack">
            <div>
              <label htmlFor="acc">Ubicación del accidente</label>
              <select id="acc" value={accident} onChange={(e) => changeAccident(e.target.value)}>
                {nodes.map((n) => (
                  <option key={n} value={n}>{n}</option>
                ))}
              </select>
            </div>
            <fieldset className="plain">
              <legend>Bases de grúas (depots) · {depots.length} seleccionada(s)</legend>
              <div className="chips">
                {nodes.map((n) => (
                  <button
                    key={n}
                    className={depots.includes(n) ? 'chip on' : 'chip'}
                    aria-pressed={depots.includes(n)}
                    onClick={() => toggleDepot(n)}
                  >
                    {depots.includes(n) ? '🚚 ' : ''}
                    {n}
                  </button>
                ))}
              </div>
            </fieldset>
            <div>
              <div className="row" style={{ marginBottom: 4 }}>
                <label htmlFor="graph" style={{ margin: 0 }}>Grafo (distrito → vecino → distancia)</label>
                <span className="spacer" />
                <label className="row" style={{ margin: 0, fontWeight: 500 }}>
                  <input type="checkbox" checked={sendGraph} onChange={(e) => setSendGraph(e.target.checked)} style={{ width: 'auto' }} />
                  enviar en la solicitud
                </label>
              </div>
              <textarea id="graph" rows={12} spellCheck={false} value={graphText} onChange={(e) => updateGraphText(e.target.value)} />
              {graphError && <div className="alert error" role="alert" style={{ marginTop: 6 }}>{graphError}</div>}
              {!sendGraph && (
                <small className="field-meta">
                  Se omitirá <code>graph</code>: el servidor usará su red por defecto.
                </small>
              )}
            </div>
            <button disabled={loading || !!graphError || !accident || !depots.length} style={{ width: '100%' }} onClick={compute}>
              {loading ? 'Calculando…' : 'Calcular ruta óptima'}
            </button>
          </div>
        </section>

        <section className="card">
          <div className="card-header">
            <h2>Resultado</h2>
            <div className="row">
              {result && <span className="pill ok">200 OK · {durationMs} ms</span>}
              {error && <span className="pill err">{error.status || 'red'}</span>}
            </div>
          </div>
          <div className="card-body stack">
            {result && (
              <>
                <div className="summary">
                  <div><small>Grúa asignada</small><strong>🚚 {result.fromDepot}</strong></div>
                  <div><small>Destino</small><strong>⚠ {result.to}</strong></div>
                  <div><small>Distancia total</small><strong>{result.distance}</strong></div>
                </div>
                <div className="path">
                  {result.path.map((p, i) => (
                    <span key={p} className="row">
                      <span className="pill">{p}</span>
                      {i < result.path.length - 1 && <span>→</span>}
                    </span>
                  ))}
                </div>
              </>
            )}
            {error && <ApiErrorAlert error={error} />}
            <GraphView graph={graph} depots={depots} accident={accident} path={result?.path ?? []} />
            {result && <JsonViewer value={result} />}
          </div>
        </section>
      </div>
    </>
  );
}
