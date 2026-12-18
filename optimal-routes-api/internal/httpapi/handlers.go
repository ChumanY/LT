package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"

	"github.com/evolution/optimal-routes-api/internal/graph"
	"github.com/evolution/optimal-routes-api/internal/routing"
)

// RouteService es el puerto que necesitan los handlers (DIP/ISP): permite
// probar la capa HTTP con dobles de prueba.
type RouteService interface {
	NearestTow(ctx context.Context, req routing.Request) (routing.Assignment, error)
	DefaultGraph(ctx context.Context) (graph.Graph, error)
}

type Handlers struct {
	service RouteService
	log     *slog.Logger
}

func NewHandlers(service RouteService, log *slog.Logger) *Handlers {
	return &Handlers{service: service, log: log}
}

// statusByCode mapea errores de negocio a HTTP.
var statusByCode = map[string]int{
	routing.CodeInvalidRequest:    http.StatusBadRequest,
	routing.CodeInvalidGraph:      http.StatusBadRequest,
	routing.CodeUnknownLocation:   http.StatusUnprocessableEntity,
	routing.CodeUnknownDepot:      http.StatusUnprocessableEntity,
	routing.CodeAccidentUnreached: http.StatusUnprocessableEntity,
}

// OptimalRoute POST /api/v1/routes/optimal
func (h *Handlers) OptimalRoute(w http.ResponseWriter, r *http.Request) {
	var req routing.Request
	dec := json.NewDecoder(r.Body)
	dec.DisallowUnknownFields()
	if err := dec.Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, routing.CodeInvalidRequest, "JSON inválido: "+err.Error())
		return
	}

	result, err := h.service.NearestTow(r.Context(), req)
	if err != nil {
		var bizErr *routing.Error
		if errors.As(err, &bizErr) {
			writeError(w, statusByCode[bizErr.Code], bizErr.Code, bizErr.Message)
			return
		}
		h.log.Error("error calculando ruta", "err", err, "method", r.Method, "path", r.URL.Path)
		writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "error interno")
		return
	}
	writeJSON(w, http.StatusOK, result)
}

// DefaultGraph GET /api/v1/graph
func (h *Handlers) DefaultGraph(w http.ResponseWriter, r *http.Request) {
	g, err := h.service.DefaultGraph(r.Context())
	if err != nil {
		h.log.Error("error obteniendo grafo", "err", err, "method", r.Method, "path", r.URL.Path)
		writeError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "error interno")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"nodes": g.Nodes(), "graph": g})
}

// Health GET /health
func (h *Handlers) Health(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]string{"status": "UP"})
}
