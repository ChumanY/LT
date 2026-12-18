package main

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/evolution/optimal-routes-api/internal/auth"
	"github.com/evolution/optimal-routes-api/internal/config"
	"github.com/evolution/optimal-routes-api/internal/httpapi"
	"github.com/evolution/optimal-routes-api/internal/routing"
)

func main() {
	log := slog.New(slog.NewJSONHandler(os.Stdout, nil))

	cfg, err := config.Load()
	if err != nil {
		log.Error("configuración inválida", "err", err)
		os.Exit(1)
	}

	provider, err := routing.LoadFileProvider(cfg.GraphFile)
	if err != nil {
		log.Error("no se pudo cargar el grafo por defecto", "err", err)
		os.Exit(1)
	}

	// Composition root: implementaciones concretas solo aquí.
	service := routing.NewService(provider, cfg.MaxNodes)
	verifier := auth.NewVerifier(auth.Config{Secret: []byte(cfg.JWTSecret), Issuer: cfg.JWTIssuer, Audience: cfg.JWTAudience})
	handler := httpapi.NewRouter(httpapi.NewHandlers(service, log), verifier, httpapi.RouterConfig{CORSOrigins: cfg.CORSOrigins}, log)

	srv := &http.Server{
		Addr:              ":" + cfg.Port,
		Handler:           handler,
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       10 * time.Second,
		WriteTimeout:      15 * time.Second,
		IdleTimeout:       60 * time.Second,
	}

	go func() {
		log.Info("optimal-routes-api escuchando", "port", cfg.Port, "env", cfg.Env, "graph", cfg.GraphFile)
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Error("servidor detenido", "err", err)
			os.Exit(1)
		}
	}()

	stop := make(chan os.Signal, 1)
	signal.Notify(stop, syscall.SIGINT, syscall.SIGTERM)
	<-stop
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := srv.Shutdown(ctx); err != nil {
		log.Error("apagado forzado: hubo solicitudes que no terminaron a tiempo", "err", err)
		return
	}
	log.Info("apagado ordenado completado")
}
